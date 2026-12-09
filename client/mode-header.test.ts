import type { PluginClientContext } from "@getpaseo/plugin/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Mode, panelStatusRpc } from "../shared/contracts";
import { ApprovalNotices } from "./approval-notices";
import { contributeModeHeader } from "./mode-header";
import type { ModeReviewController } from "./mode-coverage";

vi.mock("react-native", () => ({ View: "View", Text: "Text", Pressable: "Pressable" }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ ScrollView: "ScrollView" }));

type Observer = { snapshot(page: unknown): void; update(message: unknown): void };
type Chat = { id: string; workspaceId: string; title: string };
type Item = { title: string; icon?: string; behavior: { Content(props: object): { props: { controller: ModeReviewController } }; onPress(): Promise<void> } };
type Header = { workspaceId: string; button: Record<string, unknown>; updates: Record<string, unknown>[]; removed: boolean };
type Page = { entries: { agent: Chat }[]; pageInfo: { nextCursor: string | null } };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// A stand-in for the Paseo client: the status RPC answers from modes, header buttons record their updates.
// It has no addComposerPill, so a composer pill would fail the test.
function fakeClient(modes: Record<string, Mode>) {
  const headers: Header[] = [];
  const state = { failing: false, failSet: new Set<string>(), observer: null as Observer | null, listOptions: null as unknown, setup: Promise.resolve(), statusRead: null as Promise<void> | null, releases: 0, observerRemovals: 0, pending: [] as { requestId: string; agentId: string; action: string }[] };
  const pages = new Map<string, Promise<Page>>();
  const client = {
    rpc: async (contract: unknown, input: { agentId: string; mode: Mode; chats: { id: string; current: Mode | null }[] }) => {
      if (state.failing) throw new Error("Transport not connected");
      if (contract === panelStatusRpc) {
        if (state.statusRead) await state.statusRead;
        return { modes: { ...modes }, pending: state.pending };
      }
      const results = input.chats.filter((chat) => chat.current !== null).map((chat) => {
        if (state.failSet.has(chat.id)) return { agentId: chat.id, mode: modes[chat.id], outcome: "unconfirmed" };
        modes[chat.id] = input.mode;
        return { agentId: chat.id, mode: input.mode, outcome: "acknowledged" };
      });
      return { results };
    },
    addHeaderButton: (contribution: { id: string; workspaceId: string; button: Record<string, unknown> }) => {
      const header: Header = { workspaceId: contribution.workspaceId, button: contribution.button, updates: [], removed: false };
      headers.push(header);
      return { update: (patch: Record<string, unknown>) => header.updates.push(patch), remove: () => (header.removed = true) };
    },
    paseo: {
      agents: {
        list: async (options: { subscribe?: object; page?: { cursor?: string } }) => {
          if (!options.subscribe) {
            const page = pages.get(options.page?.cursor ?? "");
            if (!page) throw new Error("Unexpected agent page");
            return page;
          }
          state.listOptions = options;
          await state.setup;
          return {
          subscription: {
            subscribe: (observer: Observer) => {
              state.observer = observer;
              return () => { state.observerRemovals += 1; state.observer = null; };
            },
            release: async () => { state.releases += 1; },
          },
        };
        },
      },
    },
  } as unknown as PluginClientContext;
  const upsert = (chat: Chat) => state.observer?.update({ type: "agent_update", payload: { kind: "upsert", agent: chat } });
  const removeChat = (agentId: string) => state.observer?.update({ type: "agent_update", payload: { kind: "remove", agentId } });
  return { client, headers, state, modes, pages, upsert, removeChat };
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

const slack: Chat = { id: "agent-1", workspaceId: "ws-1", title: "Slack thread check" };
const notes: Chat = { id: "agent-2", workspaceId: "ws-1", title: "Notes cleanup" };
const other: Chat = { id: "agent-3", workspaceId: "ws-2", title: "Other workspace" };

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  vi.restoreAllMocks();
});

async function started(modes: Record<string, Mode>, chats: Chat[]) {
  const fake = fakeClient(modes);
  const notified: string[][] = [];
  dispose = contributeModeHeader(fake.client, new ApprovalNotices((title, body) => notified.push([title, body])));
  await settle();
  fake.state.observer?.snapshot({ entries: chats.map((agent) => ({ agent })), pageInfo: { nextCursor: null } });
  await settle();
  return { ...fake, notified };
}

const controllerOf = (item: Item) => item.behavior.Content({}).props.controller;
// Existing pagination fixtures still confirm explicitly through the real review controller.
const items = (header: Header) => (header.button.behavior as { items: Item[] }).items.map((item) => ({ ...item, behavior: { ...item.behavior, async onPress() { const controller = controllerOf(item); await controller.apply(await controller.preview()); } } }));
const live = (fake: { headers: Header[] }) => fake.headers.filter((header) => !header.removed);

describe("the workspace header mode button", () => {
  it("removes every header and releases its observer and subscription exactly once on disposal", async () => {
    const fake = await started({ "agent-1": "ask", "agent-3": "off" }, [slack, other]);
    expect(live(fake)).toHaveLength(2);
    dispose?.();
    dispose?.();
    await settle();
    expect(live(fake)).toHaveLength(0);
    expect(fake.state.observerRemovals).toBe(1);
    expect(fake.state.releases).toBe(1);
  });

  it("refuses a preview that resolves after disposal and leaves no usable control", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    const controller = controllerOf(items(fake.headers[0])[2]);
    const prior = await controller.preview();
    const status = deferred<void>();
    fake.state.statusRead = status.promise;
    const pending = controller.preview();
    const rejected = expect(pending).rejects.toThrow("workspace chat list changed");
    dispose?.();
    status.resolve();
    await rejected;
    await expect(controller.apply(prior)).rejects.toThrow("not ready");
    expect(live(fake)).toHaveLength(0);
    expect(fake.state.observerRemovals).toBe(1);
    expect(fake.state.releases).toBe(1);
    expect(fake.modes).toEqual({ "agent-1": "ask" });
  });
  it("opens a review instead of mutating when a workspace mode is chosen", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack, notes]);
    expect(items(fake.headers[0])[2].behavior).toMatchObject({ kind: "popover", Content: expect.any(Function) });
    expect(fake.modes).toEqual({ "agent-1": "ask" });
  });
  it("reviews exact chat IDs and current modes, including excluded chats, without writes", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack, notes, other]);
    const review = await controllerOf(items(fake.headers[0])[2]).preview();
    expect(review.chats).toEqual([{ id: "agent-1", title: "Slack thread check", current: "ask" }, { id: "agent-2", title: "Notes cleanup", current: null }]);
    expect(review.mode).toBe("auto");
    expect(fake.modes).toEqual({ "agent-1": "ask" });
  });
  it("refuses a reviewed action after a new member arrives without silently retargeting", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack]);
    const controller = controllerOf(items(fake.headers[0])[2]);
    const review = await controller.preview();
    fake.upsert(notes);
    await expect(controller.apply(review)).rejects.toThrow("changed; refresh and review again");
    expect(fake.modes).toEqual({ "agent-1": "ask", "agent-2": "ask" });
  });
  it("refuses a reviewed action after another window changes a current mode", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack, notes]);
    const controller = controllerOf(items(fake.headers[0])[3]);
    const review = await controller.preview();
    fake.modes["agent-2"] = "off";
    await expect(controller.apply(review)).rejects.toThrow("changed; refresh and review again");
    expect(fake.modes).toEqual({ "agent-1": "ask", "agent-2": "off" });
  });
  it("refuses an upsert even when the shared mode and chat count stay unchanged", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    const controller = controllerOf(items(fake.headers[0])[2]);
    const review = await controller.preview();
    fake.upsert({ ...slack, title: "Renamed chat" });
    await expect(controller.apply(review)).rejects.toThrow("changed; refresh and review again");
    expect(fake.modes).toEqual({ "agent-1": "ask" });
  });
  it("refuses a duplicate confirmation and confirmation after disposal", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    const controller = controllerOf(items(fake.headers[0])[2]);
    const review = await controller.preview();
    await controller.apply(review);
    await expect(controller.apply(review)).rejects.toThrow("already been used");
    const fresh = await controller.preview();
    dispose?.();
    await expect(controller.apply(fresh)).rejects.toThrow("not ready");
    expect(fake.modes).toEqual({ "agent-1": "auto" });
  });
  it("includes a newly observed equipped chat when a retained action runs before redraw", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack]);
    const off = items(live(fake)[0])[0].behavior.onPress;
    fake.upsert(notes);
    await off();
    expect(fake.modes).toEqual({ "agent-1": "off", "agent-2": "off" });
  });

  it("excludes a moved chat when a retained workspace action runs before redraw", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack, notes]);
    const off = items(live(fake)[0])[0].behavior.onPress;
    fake.upsert({ ...notes, workspaceId: "ws-2" });
    await off();
    expect(fake.modes).toEqual({ "agent-1": "off", "agent-2": "ask" });
  });

  it("uses completed reconnect membership when an old action runs before redraw", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack]);
    const off = items(live(fake)[0])[0].behavior.onPress;
    fake.state.observer?.snapshot({ entries: [{ agent: notes }], pageInfo: { nextCursor: null } });
    await off();
    expect(fake.modes).toEqual({ "agent-1": "ask", "agent-2": "off" });
  });

  it("rejects an action if membership changes while its status read is pending", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack]);
    const status = deferred<void>();
    fake.state.statusRead = status.promise;
    const action = items(live(fake)[0])[0].behavior.onPress();
    const rejected = expect(action).rejects.toThrow("workspace chat list changed");
    fake.upsert(notes);
    status.resolve();
    await rejected;
    expect(fake.modes).toEqual({ "agent-1": "ask", "agent-2": "ask" });
  });

  it("rejects a retained action when its workspace has no equipped chats", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    const off = items(live(fake)[0])[0].behavior.onPress;
    fake.removeChat(slack.id);
    await expect(off()).rejects.toThrow("no chats with computer tools");
    expect(fake.modes).toEqual({ "agent-1": "ask" });
  });

  it("sets every workspace chat including a chat on the second directory page", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off", "agent-3": "off" }, []);
    fake.pages.set("second", Promise.resolve({ entries: [{ agent: notes }, { agent: other }], pageInfo: { nextCursor: null } }));
    fake.state.observer?.snapshot({ entries: [{ agent: slack }], pageInfo: { nextCursor: "second" } });
    await settle();
    expect(live(fake)[0].button.title).toBe("Computer-use mode for all 2 chats in this workspace");
    await items(live(fake)[0])[2].behavior.onPress();
    expect(fake.modes).toEqual({ "agent-1": "auto", "agent-2": "auto", "agent-3": "off" });
  });

  it("keeps live workspace changes and removals ahead of stale bootstrap pages", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off", "agent-3": "off" }, []);
    const page = deferred<Page>();
    fake.pages.set("second", page.promise);
    fake.state.observer?.snapshot({ entries: [{ agent: slack }], pageInfo: { nextCursor: "second" } });
    fake.removeChat(slack.id);
    fake.upsert({ ...notes, workspaceId: "ws-2" });
    await settle();
    expect(live(fake)).toEqual([]);
    page.resolve({ entries: [{ agent: slack }, { agent: notes }, { agent: other }], pageInfo: { nextCursor: null } });
    await settle();
    expect(live(fake)).toHaveLength(1);
    expect(live(fake)[0]).toMatchObject({ workspaceId: "ws-2", button: { title: "Computer-use mode for all 2 chats in this workspace" } });
    await items(live(fake)[0])[2].behavior.onPress();
    expect(fake.modes).toEqual({ "agent-1": "ask", "agent-2": "auto", "agent-3": "auto" });
  });

  it("reloads all pages on reconnect and rejects old controls until membership is complete", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off" }, [slack]);
    const oldAction = items(live(fake)[0])[2].behavior.onPress;
    const page = deferred<Page>();
    fake.pages.set("reconnected", page.promise);
    fake.state.observer?.snapshot({ entries: [{ agent: slack }], pageInfo: { nextCursor: "reconnected" } });
    expect(live(fake)).toEqual([]);
    await expect(oldAction()).rejects.toThrow("workspace chat list is not ready");
    page.resolve({ entries: [{ agent: notes }], pageInfo: { nextCursor: null } });
    await settle();
    await items(live(fake)[0])[2].behavior.onPress();
    expect(fake.modes).toEqual({ "agent-1": "auto", "agent-2": "auto" });
  });

  it("ignores pages from an older snapshot after a newer snapshot completes", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off", "agent-3": "off" }, []);
    const oldPage = deferred<Page>();
    fake.pages.set("old", oldPage.promise);
    fake.pages.set("new", Promise.resolve({ entries: [{ agent: other }], pageInfo: { nextCursor: null } }));
    fake.state.observer?.snapshot({ entries: [{ agent: slack }], pageInfo: { nextCursor: "old" } });
    fake.state.observer?.snapshot({ entries: [{ agent: notes }], pageInfo: { nextCursor: "new" } });
    await settle();
    oldPage.resolve({ entries: [{ agent: slack }], pageInfo: { nextCursor: null } });
    await settle();
    expect(live(fake)).toHaveLength(2);
    expect(live(fake)[0]).toMatchObject({ workspaceId: "ws-1", button: { label: "Computer off" } });
    await items(live(fake)[0])[2].behavior.onPress();
    expect(fake.modes).toEqual({ "agent-1": "ask", "agent-2": "auto", "agent-3": "off" });
  });

  it("withholds partial controls after a page fails and recovers on the next snapshot", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = await started({ "agent-1": "ask", "agent-2": "off" }, [slack]);
    const page = deferred<Page>();
    fake.pages.set("failed", page.promise);
    fake.state.observer?.snapshot({ entries: [{ agent: slack }], pageInfo: { nextCursor: "failed" } });
    page.reject(new Error("Directory unavailable"));
    await settle();
    fake.upsert(notes);
    await settle();
    expect(live(fake)).toEqual([]);
    expect(error).toHaveBeenCalledWith("Computerise could not load all workspace chats", expect.objectContaining({ message: "Directory unavailable" }));
    fake.state.observer?.snapshot({ entries: [{ agent: slack }, { agent: notes }], pageInfo: { nextCursor: null } });
    await settle();
    expect(live(fake)[0].button.title).toBe("Computer-use mode for all 2 chats in this workspace");
  });

  it("does not recreate controls when a bootstrap page resolves after disposal", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off" }, []);
    const page = deferred<Page>();
    fake.pages.set("late", page.promise);
    fake.state.observer?.snapshot({ entries: [{ agent: slack }], pageInfo: { nextCursor: "late" } });
    dispose?.();
    page.resolve({ entries: [{ agent: notes }], pageInfo: { nextCursor: null } });
    await settle();
    expect(fake.headers).toEqual([]);
  });

  it("releases a subscription that finishes setup after disposal without attaching an observer", async () => {
    const fake = fakeClient({ "agent-1": "ask" });
    const setup = deferred<void>();
    fake.state.setup = setup.promise;
    dispose = contributeModeHeader(fake.client, new ApprovalNotices(() => undefined));
    dispose();
    setup.resolve();
    await settle();
    expect(fake.state.observer).toBeNull();
    expect(fake.state.releases).toBe(1);
    expect(fake.headers).toEqual([]);
  });

  it("selects Bypass explicitly and labels the workspace accordingly", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    await items(fake.headers[0])[3].behavior.onPress();
    await settle();
    expect(fake.modes["agent-1"]).toBe("bypass");
    expect(fake.headers[0].updates[0]).toMatchObject({ label: "Computer bypass" });
  });
  it("shows one chat's mode in its workspace header, with all four modes in its menu", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    expect(live(fake)).toHaveLength(1);
    expect(fake.headers[0]).toMatchObject({ workspaceId: "ws-1", button: { label: "Computer asks", icon: "MonitorCog", behavior: { kind: "menu" } } });
    expect(items(fake.headers[0]).map((item) => item.title)).toEqual(["Off", "Ask before actions", "Automatic", "Bypass: unrestricted apps (ignores blocks and scope)"]);
  });

  // Paseo focuses the first row when a menu opens, which looks like a selection; the check shows
  // the mode the chats are actually in.
  it("checks the mode the workspace's chats share, and no mode while they differ", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off", "agent-3": "auto" }, [slack, notes, other]);
    const [ws1, ws2] = live(fake);
    expect(items(ws1).map((item) => item.icon ?? null)).toEqual([null, null, null, null]);
    expect(items(ws2).map((item) => item.icon ?? null)).toEqual([null, null, "Check", null]);
  });

  // Paseo closes an open header menu whenever an update carries a behavior, so a refresh that finds
  // nothing new must not touch the button.
  it("leaves the button alone while nothing changes, so an open menu stays open", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    fake.upsert(slack);
    await settle();
    fake.upsert(slack);
    await settle();
    expect(fake.headers[0].updates).toEqual([]);
  });

  it("reads mixed when a workspace's chats differ, and one pick sets every chat in that workspace only", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "off", "agent-3": "off" }, [slack, notes, other]);
    const [ws1, ws2] = live(fake);
    expect(ws1).toMatchObject({ workspaceId: "ws-1", button: { label: "Computer mixed", title: "Computer-use mode for all 2 chats in this workspace" } });
    expect(items(ws1).map((item) => item.title)).toEqual(["Off for all 2 chats", "Ask before actions for all 2 chats", "Automatic for all 2 chats", "Bypass: unrestricted apps (ignores blocks and scope) for all 2 chats"]);
    await items(ws1)[2].behavior.onPress();
    await settle();
    expect(fake.modes).toEqual({ "agent-1": "auto", "agent-2": "auto", "agent-3": "off" });
    expect(ws1.updates).toHaveLength(1);
    const update = ws1.updates[0] as { title: string; label: string; behavior: { items: Item[] } };
    expect(update).toMatchObject({ title: "Computer-use mode for all 2 chats in this workspace", label: "Computer auto" });
    expect(update.behavior.items.map((item) => item.icon ?? null)).toEqual([null, null, "Check", null]);
    expect(ws2.updates).toEqual([]);
  });

  // Paseo hides background agents (for example a child created with background: true) from agent
  // lists unless asked, and they get the computer tools like any other chat in the workspace.
  it("lists background chats too, so a pick reaches every chat in the workspace", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    expect(fake.state.listOptions).toMatchObject({ includeBackground: true });
  });

  it("leaves out chats without the computer tools, so a pick never gives them a mode", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack, notes]);
    expect(fake.headers[0].button).toMatchObject({ label: "Computer asks", title: "Computer-use mode for this workspace's chat" });
    await items(fake.headers[0])[2].behavior.onPress();
    expect(fake.modes).toEqual({ "agent-1": "auto" });
  });

  it("reports how many chats it could not set, after setting the rest", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack, notes]);
    fake.state.failSet.add("agent-2");
    await expect(items(fake.headers[0])[0].behavior.onPress()).rejects.toThrow("1 of 2 chat changes acknowledged; 1 failed or unconfirmed");
    expect(fake.modes["agent-1"]).toBe("off");
  });

  it("resends the menu only when the chat count or the shared mode changes", async () => {
    const fake = await started({ "agent-1": "ask", "agent-2": "ask" }, [slack]);
    fake.upsert(notes);
    await settle();
    expect(fake.headers[0].updates).toHaveLength(1);
    const update = fake.headers[0].updates[0] as { label: string; behavior: { items: Item[] } };
    expect(update.label).toBe("Computer asks");
    expect(update.behavior.items.map((item) => item.title)).toContain("Automatic for all 2 chats");
  });

  it("removes the button when the workspace's last chat goes", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    fake.removeChat("agent-1");
    await settle();
    expect(live(fake)).toEqual([]);
  });

  it("notifies about a waiting approval once, naming the agent's chat", async () => {
    const fake = await started({ "agent-1": "ask" }, [slack]);
    fake.state.pending = [{ requestId: "r1", agentId: "agent-1", action: "open Slack (com.tinyspeck.slackmacgap)" }];
    fake.upsert(slack);
    await settle();
    fake.upsert(slack);
    await settle();
    expect(fake.notified).toEqual([["Computer action waiting", "Slack thread check: open Slack (com.tinyspeck.slackmacgap)"]]);
  });

  it("reports a failed refresh once until a refresh succeeds again", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = await started({ "agent-1": "ask" }, [slack]);
    fake.state.failing = true;
    fake.upsert(slack);
    await settle();
    fake.upsert(slack);
    await settle();
    expect(error).toHaveBeenCalledTimes(1);
    fake.state.failing = false;
    fake.upsert(slack);
    await settle();
    fake.state.failing = true;
    fake.upsert(slack);
    await settle();
    expect(error).toHaveBeenCalledTimes(2);
  });
});

import type { PluginButton, PluginButtonContentProps, PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { createElement } from "react";
import { modeSchema, panelStatusRpc, setReviewedModesRpc, type Mode } from "../shared/contracts";
import { MODE_LABELS } from "../shared/modes";
import type { ApprovalNotices } from "./approval-notices";
import { modeCoverage, sameCoverage, type ModeReview, type ModeReviewController } from "./mode-coverage";
import { ModeCoverageReview } from "./mode-review";

const LABEL: Record<Mode, string> = { off: "Computer off", ask: "Computer asks", auto: "Computer auto", bypass: "Computer bypass" };
const CHOICE = { ...MODE_LABELS, bypass: "Bypass: unrestricted apps (ignores blocks and scope)" };

const title = (count: number) => (count === 1 ? "Computer-use mode for this workspace's chat" : `Computer-use mode for all ${count} chats in this workspace`);
// The mode every chat in the workspace is in, or null while they differ.
const sharedMode = (modes: readonly Mode[]): Mode | null => (modes.every((mode) => mode === modes[0]) ? modes[0] : null);

// shown is the chat count and shared mode the button was last drawn for.
type Shown = { registration: PluginButtonRegistration; shown: string };
type Chat = { id: string; workspaceId: string; title: string };

// Paseo gives a header button its workspace but not the chat in front, so the header sets the mode
// of every chat in the workspace that has the computer tools. One 2-second poll keeps each
// workspace's button current and raises a notice for each approval waiting on the user.
export function contributeModeHeader(client: PluginClientContext, notices: ApprovalNotices) {
  const buttons = new Map<string, Shown>();
  const chats = new Map<string, Chat>();
  const lifetime = new AbortController();
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let removeObserver: (() => void) | undefined;
  let releaseSubscription: (() => Promise<void>) | undefined;
  let failing = false;
  let membershipReady = false;
  let revision = 0;
  let bootstrap: { controller: AbortController; updates: Map<string, Chat | null> } | undefined;

  const clearButtons = () => {
    for (const shown of buttons.values()) shown.registration.remove();
    buttons.clear();
  };

  const preview = async (workspaceId: string, mode: Mode) => {
    if (disposed || !membershipReady) throw new Error("The workspace chat list is not ready; wait for it to finish loading");
    const currentRevision = revision;
    const status = await client.rpc(panelStatusRpc, {});
    if (disposed || !membershipReady || currentRevision !== revision) throw new Error("The workspace chat list changed; choose the mode again");
    return modeCoverage(workspaceId, currentRevision, mode, chats.values(), status.modes);
  };
  const reviewContent = (workspaceId: string, mode: Mode) => {
    const issued = new WeakSet<ModeReview>();
    let applying = false;
    const controller: ModeReviewController = {
      async preview() {
        const review = await preview(workspaceId, mode);
        issued.add(review);
        return review;
      },
      async apply(review) {
        if (applying || !issued.delete(review)) throw new Error("This review has already been used; refresh and review again");
        applying = true;
        try {
          const latest = await preview(workspaceId, mode);
          if (!sameCoverage(review, latest)) throw new Error("Workspace chats or modes changed; refresh and review again. No changes were sent");
          const chatIds = review.chats.filter((chat) => chat.current !== null).map((chat) => chat.id);
          if (!chatIds.length) throw new Error("This workspace has no chats with computer tools; refresh the workspace controls");
          const { results } = await client.rpc(setReviewedModesRpc, { workspaceId, mode, chats: review.chats.map(({ id, current }) => ({ id, current })) }).catch((error: unknown) => {
            throw new Error(`Workspace change was not acknowledged: ${error instanceof Error ? error.message : String(error)}. Changes may be partial or unconfirmed; refresh and review before trying again`);
          });
          refreshNow();
          const failed = results.filter((result) => result.outcome !== "acknowledged").length;
          if (failed) throw new Error(`${chatIds.length - failed} of ${chatIds.length} chat changes acknowledged; ${failed} failed or unconfirmed. ${results.map((result) => `${result.agentId}: ${result.outcome} (${MODE_LABELS[result.mode]})`).join("; ")}. A partial change is possible; refresh and review again`);
          return `${MODE_LABELS[mode]} acknowledged for ${chatIds.length} chats. Refresh to see current modes.`;
        } finally { applying = false; }
      },
    };
    return (props: PluginButtonContentProps) => createElement(ModeCoverageReview, { ...props, controller });
  };
  // Paseo focuses the first row when a menu opens, which reads like a selection, and gives plugin
  // rows no checked state; the shared mode's row carries a check icon instead.
  const menu = (workspaceId: string, count: number, shared: Mode | null): PluginButton["behavior"] => ({
    kind: "menu",
    items: modeSchema.options.map((mode) => ({
      kind: "item",
      id: mode,
      title: count === 1 ? CHOICE[mode] : `${CHOICE[mode]} for all ${count} chats`,
      ...(mode === shared ? { icon: "Check" } : {}),
      behavior: { kind: "popover", Content: reviewContent(workspaceId, mode) },
    })),
  });

  const refresh = async () => {
    if (disposed || !membershipReady) return;
    const currentRevision = revision;
    const status = await client.rpc(panelStatusRpc, {});
    if (disposed || !membershipReady || currentRevision !== revision) return;
    const workspaces = new Map<string, { chatIds: string[]; modes: Mode[] }>();
    for (const chat of chats.values()) {
      if (!Object.hasOwn(status.modes, chat.id)) continue;
      const group = workspaces.get(chat.workspaceId) ?? { chatIds: [], modes: [] };
      group.chatIds.push(chat.id);
      group.modes.push(status.modes[chat.id]);
      workspaces.set(chat.workspaceId, group);
    }
    for (const [workspaceId, shown] of buttons) {
      if (workspaces.has(workspaceId)) continue;
      shown.registration.remove();
      buttons.delete(workspaceId);
    }
    for (const [workspaceId, { chatIds, modes }] of workspaces) {
      const shared = sharedMode(modes);
      const button: PluginButton = {
        title: title(chatIds.length),
        label: shared === null ? "Computer mixed" : LABEL[shared],
        icon: "MonitorCog",
        behavior: menu(workspaceId, chatIds.length, shared),
      };
      const drawn = `${chatIds.length}:${shared ?? "mixed"}`;
      const existing = buttons.get(workspaceId);
      if (!existing) {
        buttons.set(workspaceId, { registration: client.addHeaderButton({ id: "computer-mode", workspaceId, button }), shown: drawn });
        continue;
      }
      // Paseo closes an open menu on any update that carries a behavior. Everything the button
      // shows follows from the chat count and the shared mode, so it is resent only when one of
      // them changes, which happens right after a pick, when the menu has closed anyway.
      if (existing.shown !== drawn) existing.registration.update({ title: button.title, label: button.label, behavior: button.behavior });
      existing.shown = drawn;
    }
    notices.update(status.pending, (agentId) => chats.get(agentId)?.title ?? agentId);
  };
  // Refreshes run every 2 seconds, so a lost connection is reported once, not on every attempt.
  function refreshNow() {
    void refresh().then(
      () => {
        failing = false;
      },
      (error: unknown) => {
        if (!disposed && !failing) console.error("Computerise could not refresh the header controls", error);
        failing = true;
      },
    );
  }
  void client.paseo.agents.list({ subscribe: {}, includeBackground: true, page: { limit: 200 }, signal: lifetime.signal }).then(async ({ subscription }) => {
    if (disposed) {
      await subscription.release();
      return;
    }
    releaseSubscription = () => subscription.release();
    removeObserver = subscription.subscribe({
      snapshot({ entries, pageInfo }) {
        bootstrap?.controller.abort();
        const loading = { controller: new AbortController(), updates: new Map<string, Chat | null>() };
        bootstrap = loading;
        membershipReady = false;
        revision += 1;
        clearButtons();
        const loaded = new Map<string, Chat>();
        for (const { agent } of entries) if (agent.workspaceId) loaded.set(agent.id, { id: agent.id, workspaceId: agent.workspaceId, title: agent.title ?? agent.id });
        // Live changes win over pages read while this snapshot is being completed.
        void (async () => {
          let cursor = pageInfo.nextCursor;
          const seen = new Set<string>();
          while (cursor) {
            if (seen.has(cursor)) throw new Error("The agent list repeated a page; refresh to try again");
            seen.add(cursor);
            const page = await client.paseo.agents.list({ includeBackground: true, page: { limit: 200, cursor }, signal: loading.controller.signal });
            if (disposed || bootstrap !== loading) return;
            for (const { agent } of page.entries) if (agent.workspaceId) loaded.set(agent.id, { id: agent.id, workspaceId: agent.workspaceId, title: agent.title ?? agent.id });
            cursor = page.pageInfo.nextCursor;
          }
          if (disposed || bootstrap !== loading) return;
          for (const [id, chat] of loading.updates) {
            if (chat) loaded.set(id, chat);
            else loaded.delete(id);
          }
          chats.clear();
          for (const [id, chat] of loaded) chats.set(id, chat);
          bootstrap = undefined;
          membershipReady = true;
          refreshNow();
        })().catch((error: unknown) => {
          if (!disposed && bootstrap === loading) console.error("Computerise could not load all workspace chats", error);
        });
      },
      update(message) {
        if (message.type !== "agent_update") return;
        const update = message.payload;
        const id = update.kind === "upsert" ? update.agent.id : update.agentId;
        const chat = update.kind === "upsert" && update.agent.workspaceId ? { id, workspaceId: update.agent.workspaceId, title: update.agent.title ?? id } : null;
        revision += 1;
        if (bootstrap) bootstrap.updates.set(id, chat);
        else if (chat) chats.set(id, chat);
        else chats.delete(id);
        refreshNow();
      },
    });
    timer = setInterval(refreshNow, 2_000);
  }).catch((error: unknown) => !disposed && console.error("Computerise could not observe agents", error));

  return () => {
    if (disposed) return;
    disposed = true;
    lifetime.abort();
    bootstrap?.controller.abort();
    if (timer) clearInterval(timer);
    removeObserver?.();
    void releaseSubscription?.().catch(() => undefined);
    clearButtons();
    chats.clear();
  };
}

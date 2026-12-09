import type { Mode } from "../shared/contracts";

export type CoverageChat = { id: string; workspaceId: string; title: string };
export type ModeReview = {
  workspaceId: string;
  revision: number;
  mode: Mode;
  chats: { id: string; title: string; current: Mode | null }[];
};

export type ModeReviewController = {
  preview(): Promise<ModeReview>;
  apply(review: ModeReview): Promise<string>;
};

export function modeCoverage(workspaceId: string, revision: number, mode: Mode, chats: Iterable<CoverageChat>, modes: Record<string, Mode>): ModeReview {
  return {
    workspaceId, revision, mode,
    chats: [...chats].filter((chat) => chat.workspaceId === workspaceId).map(({ id, title }) => ({ id, title, current: Object.hasOwn(modes, id) ? modes[id] : null })).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function sameCoverage(review: ModeReview, latest: ModeReview): boolean {
  return review.workspaceId === latest.workspaceId && review.revision === latest.revision && review.mode === latest.mode && review.chats.length === latest.chats.length
    && review.chats.every((chat, index) => chat.id === latest.chats[index].id && chat.current === latest.chats[index].current);
}

import { expect, it } from "vitest";
import type { MenuItem } from "../ui/menu-model";
import { groupAgentMenu, groupAssistantMenu } from "./agent-menu-layout";

const action = (key: string): MenuItem => ({ key, label: key, onSelect: () => {} });
const keys = (items: MenuItem[]) => items.map((item) => item.key);

it("keeps the section order directly in the popup without a More submenu for every subset of primary and destructive actions", () => {
  const primary = ["back-to-chat", "stop", "seen", "rename", "pin"];
  const secondary = ["files", "mute", "cwd"];
  for (let mask = 0; mask < 1 << primary.length; mask++) {
    const offered = primary.filter((_, index) => mask & (1 << index));
    for (const last of [[], ["delete"], ["close"], ["close", "delete"]]) {
      const items = groupAgentMenu([...last, ...offered, ...secondary].reverse().map(action), [action("git")]);
      expect(keys(items)).toEqual([...offered, ...secondary, "pane:git", ...last]);
      expect(items.some((it) => it.key === "more")).toBe(false);
      const expectedDividers = [
        ...(offered.length ? ["files"] : []),
        "mute",
        "cwd",
        "pane:git",
        ...last.slice(0, 1),
      ];
      expect(items.filter((it) => it.divider).map((it) => it.key)).toEqual(expectedDividers);
    }
  }
});

it("preserves an action's submenu, confirmation and callback directly at the top level", () => {
  const git = { ...action("node-git"), children: [{ ...action("push"), confirm: "Push?" }] };
  const items = groupAgentMenu([], [git]);
  expect(items[0]).toMatchObject({ ...git, key: "pane:node-git" });
  expect(keys(groupAgentMenu([action("delete")]))).toEqual(["delete"]);
});

it("keeps a panel's own Delete separate from deleting the Agent chat", () => {
  const removeTask = action("delete");
  const items = groupAgentMenu([action("close"), action("delete")], [removeTask]);
  expect(keys(items)).toEqual(["pane:delete", "close", "delete"]);
  expect(items[0].onSelect).toBe(removeTask.onSelect);
  expect(items.filter((it) => it.divider).map((it) => it.key)).toEqual(["close"]);
});

it("lays a Persona conversation's menu out in the phone's sections and order, every item once", () => {
  // the order the chat builds them in (ChatView `own`, AssistantChat useAssistantMenu)
  const built = ["profile", "kb", "main", "archive", "compact", "copyinfo", "stop", "search", "export", "info", "rename", "sid", "cwd", "resume", "extension-thing"];
  const items = groupAssistantMenu(built.map(action));
  expect(keys(items)).toEqual(["kb", "profile", "search", "extension-thing", "main", "cwd", "copyinfo", "sid", "resume", "export", "compact", "info", "rename", "stop", "archive"]);
  expect(items.filter((item) => item.divider).map((item) => item.key)).toEqual(["cwd", "compact", "info", "archive"]);
  // the main conversation: no way back, no Archive, its context section whole
  const main = groupAssistantMenu(["profile", "kb", "compact", "clear", "newmain", "copyinfo", "background-activity", "info", "sid", "cwd"].map(action));
  expect(keys(main)).toEqual(["kb", "profile", "background-activity", "cwd", "copyinfo", "sid", "compact", "clear", "newmain", "info"]);
  expect(main.filter((item) => item.divider).map((item) => item.key)).toEqual(["cwd", "compact", "info"]);
  // Ask on the side… heads the context section, just before Compact
  const side = groupAssistantMenu(["profile", "kb", "side-chat", "compact", "copyinfo", "info"].map(action));
  expect(keys(side)).toEqual(["kb", "profile", "copyinfo", "side-chat", "compact", "info"]);
  expect(side.filter((item) => item.divider).map((item) => item.key)).toEqual(["copyinfo", "side-chat", "info"]);
  expect(groupAssistantMenu([])).toEqual([]);
});

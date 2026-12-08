import { beforeAll } from "vitest";
import { agentMenuLayout } from "../views/AgentMenus";

// a single Agent's menu opens once its layout is in (views/AgentMenus.tsx agentMenuLayout, #18057): every file that
// opens one here has it in before its first test, so a click opens the menu at once
beforeAll(() => agentMenuLayout.load());

/** Return the open single-Agent menu (all actions live directly in the popup, without a More submenu). */
export function openAgentMore() {
  const menu = [...document.querySelectorAll<HTMLElement>('[role="menu"]')].at(-1);
  if (!menu) throw new Error("The Agent menu is not open");
  return menu;
}

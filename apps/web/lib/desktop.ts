/** Single command used to start the local desktop bridge. Imported by
 * the Desktop tab health strip and the approval queue disclosure — there
 * is exactly one source of truth for this string. The secret is NEVER
 * interpolated; the command shows a placeholder the owner fills in. */
export const DESKTOP_BRIDGE_START_CMD =
  "cd desktop && export AION_AGENT_SECRET=... && python -m aion_desktop.bridge";

/*
 * What is different about the Scholar chat on this site. The routes, the cards and the tests are the same files in both
 * site repos (see lib/scholar/SHARED.sha256), and this one is not.
 */

/** Whether the chat answers at all. Here the widget is on every page (app/layout.tsx), so it always does. */
export const chatIsOpen = (): boolean => true

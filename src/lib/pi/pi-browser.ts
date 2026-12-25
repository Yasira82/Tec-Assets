// Is this Pi Browser? Read from the user agent alone, so the server (middleware) and the page answer the same.
//
// The Hub's rule (tec-app lib-client/app-entry.ts): Pi Browser names itself, or is an Android webview. Anywhere else
// Pi cannot sign the visitor in, so they still go through the Hub.
export const isPiBrowser = (userAgent: string): boolean =>
  /PiBrowser|Pi Network|MinePI/i.test(userAgent) || (/Android/i.test(userAgent) && /;\s*wv\)/.test(userAgent));

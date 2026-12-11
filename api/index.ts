import { createHostedApp } from "../src/server/hosted.js";

let app: ReturnType<typeof createHostedApp> | undefined;

export default {
  fetch(request: Request) {
    app ??= createHostedApp(process.env);
    const url = new URL(request.url);
    const rewritten = url.searchParams.get("path");
    if (url.pathname === "/api" && rewritten) {
      url.pathname = `/api/${rewritten}`;
      url.searchParams.delete("path");
      return app.fetch(new Request(url, request));
    }
    return app.fetch(request);
  },
};

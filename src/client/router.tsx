import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

const subscribe = (onChange: () => void) => {
  addEventListener("popstate", onChange);
  return () => removeEventListener("popstate", onChange);
};

/** Push a same-origin path without reloading the page. */
export function navigate(path: string, { replace = false } = {}) {
  if (path !== location.pathname + location.search + location.hash) {
    history[replace ? "replaceState" : "pushState"](null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }
  if (replace) return;
  const hash = new URL(path, location.href).hash.slice(1);
  // Let the new page render before looking for the anchor.
  setTimeout(() => {
    const target = hash && document.getElementById(hash);
    if (target) target.scrollIntoView();
    else scrollTo(0, 0);
  }, 0);
}

export function usePath() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}

/** Early links used "#/game/<id>": send them to the game's path. */
export function redirectLegacyHash() {
  const id = /^#\/game\/([\w-]+)/.exec(location.hash)?.[1];
  if (id) history.replaceState(null, "", `/play/${id}`);
}

export type Route =
  | { page: "home" }
  | { page: "play" }
  | { page: "game"; id: string }
  | { page: "admin" }
  | { page: "account" }
  | { page: "privacy" }
  | { page: "terms" }
  | { page: "missing" };

export function matchRoute(path: string): Route {
  const clean = path.replace(/\/+$/, "") || "/";
  if (clean === "/") return { page: "home" };
  if (clean === "/play") return { page: "play" };
  const game = /^\/play\/([\w-]+)$/.exec(clean);
  if (game) return { page: "game", id: game[1]! };
  for (const page of ["admin", "account", "privacy", "terms"] as const)
    if (clean === `/${page}`) return { page };
  return { page: "missing" };
}

/** An anchor that navigates in place for plain left clicks. */
export function Link({
  href,
  onClick,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  function handle(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      rest.target
    )
      return;
    event.preventDefault();
    navigate(href);
  }
  return <a href={href} onClick={handle} {...rest} />;
}

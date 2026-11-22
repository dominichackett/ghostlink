export const ROUTE_ALLOWLIST: string[];
export function routeOf(relativePath: string): string | null;
export function isAllowedRoute(route: string): boolean;
export function findDisallowedRoutes(appDir: string): string[];
export function isAllowedPublicFile(relativePath: string): boolean;
export function findDisallowedPublicFiles(publicDir: string): string[];

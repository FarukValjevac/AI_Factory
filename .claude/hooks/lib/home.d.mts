// Types for home.mjs (the hooks are plain JS); the logic matches src/projects/home.ts.
export function homesBase(env?: NodeJS.ProcessEnv): string;
export function projectRoot(dir: string): string;
export function defaultRegister(env?: NodeJS.ProcessEnv): string;
export function projectName(root: string, registerFile?: string): string;
export function factoryHome(root: string, registerFile?: string, env?: NodeJS.ProcessEnv): string;
export function isFactoryRepo(root: string): boolean;
export function isInside(dir: string, path: string): boolean;
export function guardsApply(input: unknown, env?: NodeJS.ProcessEnv): boolean;

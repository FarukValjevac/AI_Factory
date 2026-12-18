import pkg from "../package.json" with { type: "json" };

/** The factory's version, read from package.json. */
export const FACTORY_VERSION: string = pkg.version;

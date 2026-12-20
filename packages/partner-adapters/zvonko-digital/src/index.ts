import { registerAdapter } from "@ocean/partner-adapters";
import { zvonkoDigitalAdapter } from "./adapter";

registerAdapter(zvonkoDigitalAdapter);

export * from "./adapter";
export * from "./ern432";
export * from "./naming";
export * from "./rules";

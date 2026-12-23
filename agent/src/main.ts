import { parseCliArgs } from "@/client/cli";
import { bootApp } from "./core/app/boot";

const args = parseCliArgs(process.argv.slice(2));

await bootApp(args);

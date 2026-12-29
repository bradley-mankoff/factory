/**
 * A scratch Factory folder for starting a Manager through its real launcher with the real
 * pi: copies of the files below, plus any a test's extensions need named in `extraFiles`.
 * This is the list for tests that populate a Factory folder through this fixture;
 * tests/pm.test.ts copies launcher files its own way and keeps lists of its own there.
 */
import fs from "node:fs";
import path from "node:path";

/** The files a launcher start needs from its own Factory folder, beside `bin/factory_core`,
 * which populateLauncherFactory copies whole. `project-manager/who.ts` is among them not
 * because `start` reads it itself — it does not — but because the extensions tests link in
 * (record.ts, model-roles.ts) import it from beside the real file their link resolves to. */
const launcherFactoryFiles = [
	"GLOSSARY.md",
	"bin/merge-json",
	"bin/herdr-default-guard",
	"bin/pm-find-manager",
	"bin/record",
	"bin/pm-pane",
	"project-manager/instructions.md",
	"project-manager/not-a-project.md",
	"project-manager/shared.md",
	"project-manager/who.ts",
	"project-manager/skill-args.sh",
	"project-manager/start",
];

/** Populates `factory` as a Factory folder a launcher start can run from: `bin/factory_core`
 * whole (the programs import it) and launcherFactoryFiles with `extraFiles`, each copied
 * keeping the mode its source carries, so a copied executable stays executable. */
export function populateLauncherFactory(root: string, factory: string, extraFiles: Array<string> = []): void {
	fs.cpSync(path.join(root, "bin", "factory_core"), path.join(factory, "bin", "factory_core"), { recursive: true });

	for (const file of [...launcherFactoryFiles, ...extraFiles]) {
		const source = path.join(root, file);
		const target = path.join(factory, file);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.copyFileSync(source, target);
		fs.chmodSync(target, fs.statSync(source).mode);
	}
}

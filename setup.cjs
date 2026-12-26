const { build, Platform } = require("electron-builder"),
  fs = require("fs"),
  path = require("path"),
  R = require("resedit");
build({
  targets: Platform.WINDOWS.createTarget(["nsis"]),
  config: {
    appId: "studio.ai.creative.localdisk",
    electronVersion: "43.8.9",
    electronDist:
      path.dirname(require.resolve("electron/package.json")) + "/dist",
    npmRebuild: false,
    files: ["app/**/*","skills/**/*", "package.json"],
    asar: true,
    directories: { output: "setup182" },
    win: {
      icon: "app/icon.ico",
      signAndEditExecutable: false,
      executableName: "AICreativeStudio",
      artifactName: "AICreativeStudio-Setup-1.8.2.exe",
    },
    nsis: {
      include: "drive.nsh",
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      allowElevation: false,
      installerLanguages: ["zh_CN"],
      language: "2052",
      perMachine: false,
      runAfterFinish: false,
      createDesktopShortcut: true,
      shortcutName: "AI Creative Studio（本地盘版）",
      installerIcon: "app/icon.ico",
      uninstallerIcon: "app/icon.ico",
      deleteAppDataOnUninstall: false,
    },
    afterPack: async ({ appOutDir }) => {
      const file = path.join(appOutDir, "AICreativeStudio.exe");
      const pe = R.NtExecutable.from(fs.readFileSync(file), {
          ignoreCert: true,
        }),
        r = R.NtExecutableResource.from(pe);
      R.Resource.IconGroupEntry.replaceIconsForResource(
        r.entries,
        1,
        1033,
        R.Data.IconFile.from(fs.readFileSync("app/icon.ico")).icons.map(
          (i) => i.data,
        ),
      );
      for (const v of R.Resource.VersionInfo.fromEntries(r.entries)) {
        v.setStringValues(
          { lang: 1033, codepage: 1200 },
          {
            FileDescription: "AI Creative Studio",
            ProductName: "AI Creative Studio",
            CompanyName: "AI Creative Studio",
            OriginalFilename: "AICreativeStudio.exe",
            InternalName: "AICreativeStudio",
          },
        );
        v.setFileVersion(1, 8, 2, 0);
        v.setProductVersion(1, 8, 2, 0);
        v.outputToResourceEntries(r.entries);
      }
      r.outputResource(pe);
      fs.writeFileSync(file, Buffer.from(pe.generate()));
    },
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

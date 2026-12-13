import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import Unocss from "unocss/vite";
import viteCompression from "vite-plugin-compression";
import Markdown from "vite-plugin-md";
import Pages from "vite-plugin-pages";
import { defineConfig, type PluginOption } from "vite-plus";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function separateSourcemaps(): PluginOption {
  return {
    name: "separate-sourcemaps",
    enforce: "post",
    apply: "build",
    async closeBundle() {
      const assetsDir = path.resolve(__dirname, "dist/assets");
      const targetDir = path.resolve(__dirname, "dist-maps");
      if (!fs.existsSync(assetsDir)) {
        return;
      }
      await fs.promises.rm(targetDir, { recursive: true, force: true });
      await fs.promises.mkdir(targetDir, { recursive: true });

      const files = await fs.promises.readdir(assetsDir);
      for (const file of files) {
        if (file.endsWith(".map") || file.endsWith(".map.gz")) {
          const src = path.join(assetsDir, file);
          const dest = path.join(targetDir, file);
          await fs.promises.rename(src, dest);
        }
      }
    },
  };
}

function elementPlusOnDemand(): PluginOption {
  const epComponentsDir = path.resolve(__dirname, "node_modules/element-plus/es/components");
  const styleCache = new Map<string, boolean>();
  const exportToDir = new Map<string, string>();

  // 启动时扫描一次 element-plus 子模块导出映射，把 barrel 导入精准重写到子路径以彻底启用 tree-shaking
  if (fs.existsSync(epComponentsDir)) {
    for (const dir of fs.readdirSync(epComponentsDir)) {
      const idxPath = path.join(epComponentsDir, dir, "index.mjs");
      if (!fs.existsSync(idxPath)) continue;
      const content = fs.readFileSync(idxPath, "utf8");
      for (const m of content.matchAll(/\b(El[A-Z][A-Za-z0-9]*)\b/g)) {
        const sym = m[1]!;
        if (!exportToDir.has(sym)) {
          exportToDir.set(sym, dir);
        }
      }
    }
  }

  function hasStyle(kebab: string): boolean {
    const cached = styleCache.get(kebab);
    if (cached !== undefined) return cached;
    const exists = fs.existsSync(path.join(epComponentsDir, kebab, "style/css.mjs"));
    styleCache.set(kebab, exists);
    return exists;
  }

  return {
    name: "element-plus-on-demand",
    enforce: "post",
    transform(code: string, id: string) {
      if (id.includes("node_modules") || id.includes("type=style")) return null;
      if (!code.includes("element-plus")) return null;

      const styles = new Set<string>();
      let changed = false;
      const importRe = /import\s*\{([^}]+)\}\s*from\s*["']element-plus["']\s*;?/g;

      const nextCode = code.replace(importRe, (fullMatch, specifiers: string) => {
        const byDir = new Map<string, string[]>();
        const fallback: string[] = [];

        for (const raw of specifiers.split(",")) {
          const item = raw.trim();
          if (!item || item.startsWith("type ")) continue;
          const [imported, alias] = item.split(/\s+as\s+/).map((s) => s.trim());
          if (!imported) continue;

          if (imported.startsWith("El")) {
            const base = imported.replace(/^El/, "").replace(/Directive$/, "");
            const kebab = base.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
            if (hasStyle(kebab)) {
              styles.add(`import "element-plus/es/components/${kebab}/style/css";`);
            }
          }

          const dir = exportToDir.get(imported);
          if (dir) {
            const list = byDir.get(dir) ?? [];
            list.push(alias ? `${imported} as ${alias}` : imported);
            byDir.set(dir, list);
          } else {
            fallback.push(item);
          }
        }

        if (byDir.size === 0) return fullMatch;
        changed = true;
        const lines: string[] = [];
        for (const [dir, syms] of byDir) {
          lines.push(
            `import { ${syms.join(", ")} } from "element-plus/es/components/${dir}/index.mjs";`,
          );
        }
        if (fallback.length > 0) {
          lines.push(`import { ${fallback.join(", ")} } from "element-plus";`);
        }
        return lines.join("\n");
      });

      if (!changed && styles.size === 0) return null;
      if (styles.size > 0) {
        styles.add('import "element-plus/theme-chalk/dark/css-vars.css";');
      }
      return {
        code: `${Array.from(styles).join("\n")}\n${nextCode}`,
        map: null,
      };
    },
  };
}

function injectBuildTime(): PluginOption {
  return {
    name: "inject-build-time",
    transformIndexHtml(html: string) {
      const buildTime = new Date().toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
      return html.replace(
        "</head>",
        `  <meta name="build-time" content="${buildTime}" />\n  </head>`,
      );
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  staged: {
    "*.{js,ts,tsx,vue,svelte}": "vp check --fix",
  },
  lint: {
    ignorePatterns: ["dist/**", "node_modules/**", "cactbot/**"],
    rules: {},
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {
    ignorePatterns: ["dist/**", "node_modules/**", "cactbot/**"],
  },
  base: "/ff14-overlay-vue/",
  build: {
    outDir: "./dist",
    rolldownOptions: {
      output: {
        chunkFileNames: "assets/[name]-[hash].js",
        entryFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash].[ext]",
        codeSplitting: {
          groups: [
            {
              name: "vendor-vue",
              test: /node_modules[\\/](vue|@vue|@vueuse)[\\/]|plugin-vue:export-helper/,
              priority: 50,
            },
            {
              name: "vendor-vue-i18n",
              test: /node_modules[\\/](vue-i18n|@intlify)[\\/]|src[\\/]composables[\\/]useLang\.ts|src[\\/]utils[\\/]util\.ts/,
              priority: 45,
            },
            {
              name: "vendor-vue-router",
              test: /node_modules[\\/]vue-router[\\/]/,
              priority: 45,
            },
            {
              name: "vendor-pinia",
              test: /node_modules[\\/]pinia[\\/]/,
              priority: 45,
            },
            {
              name: "vendor-echarts",
              test: /node_modules[\\/](echarts|zrender|vue-echarts)[\\/]/,
              priority: 40,
            },
            {
              name: "vendor-codemirror",
              test: /node_modules[\\/](@codemirror|@lezer)[\\/]/,
              priority: 40,
            },
            {
              name: "vendor-ep-core",
              test: /node_modules[\\/](element-plus|@element-plus|@popperjs|lodash-unified|async-validator|@ctrl[\\/]tinycolor|dayjs|normalize-wheel-es|memoize-one)[\\/]/,
              minShareCount: 6,
              priority: 35,
            },
            {
              name: "vendor-ep-extra",
              test: /node_modules[\\/](element-plus|@element-plus|@popperjs|lodash-unified|async-validator|@ctrl[\\/]tinycolor|dayjs|normalize-wheel-es|memoize-one)[\\/]/,
              minShareCount: 2,
              priority: 30,
            },
            {
              name: "shared-cactbot-core",
              test: /cactbot[\\/]resources[\\/](overlay_plugin_api|netlog_defs|content_type|regexes|netregexes)/,
              priority: 20,
            },
            {
              name: "shared-lite",
              test: /src[\\/](utils[\\/](time|clipboard)|composables[\\/](useDev|useIndexedDB)|resources[\\/](jobSortOrder|jobResourceActionCost))\.(ts|js)$|node_modules[\\/]idb[\\/]/,
              priority: 15,
            },
          ],
        },
      },
      onwarn(warning, warn) {
        if (warning.code === "EVAL" && warning.id?.includes("cactbot/resources/user_config.ts")) {
          return;
        }
        if (warning.code === "INVALID_ANNOTATION") {
          return;
        }
        warn(warning);
      },
    },
    chunkSizeWarningLimit: 2000,
    reportCompressedSize: false,
    sourcemap: "hidden",
  },
  plugins: [
    vue({
      include: [/\.vue$/, /\.md$/],
    }),
    Markdown(),
    viteCompression({
      algorithm: "gzip",
      ext: ".gz",
      threshold: 1024,
      deleteOriginFile: false,
    }),
    Unocss() as unknown as PluginOption,
    Pages({
      importMode: "async",
    }),
    elementPlusOnDemand(),
    injectBuildTime(),
    separateSourcemaps(),
  ],
  css: {
    preprocessorOptions: {
      scss: {
        api: "modern",
      } as Record<string, unknown>,
    },
  },
  define: {
    __VUE_OPTIONS_API__: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: true,
    port: 3000,
    open: true,
    cors: true,
    strictPort: false,
    hmr: {
      overlay: false,
    },
  },
  preview: {
    port: 5000,
    open: true,
    cors: true,
  },
  optimizeDeps: {
    include: ["vue", "vue-router", "pinia", "element-plus", "@vueuse/core"],
  },
});

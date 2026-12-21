import lucide from "@codenhub/icons/data/lucide";
import { icons } from "@codenhub/icons/frisket";
import { styles } from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  /* `apps/demo` mounts this build at `/frisket/`, the package directory name,
     per the URL scheme in `docs/specs/packages-demo.md`. */
  base: "/frisket/",
  plugins: [
    /* The page's own styles go through frisket too: `@codenhub/styles/native`
       is replaced with the rules the page's classes use, and the icons arrive
       through `virtual:icons.css`. */
    frisket({ presets: [styles(), icons({ families: [lucide], defaultPrefix: "lucide" })] }),
  ],
  worker: {
    format: "es",
  },
  server: {
    port: 5204,
  },
});

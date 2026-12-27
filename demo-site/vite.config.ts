import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // The timeline section imports the app's own scheduling logic from ../frontend/src/lib.
  server: { port: 5174, strictPort: true, fs: { allow: [".."] } },
});

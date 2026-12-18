import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sin `cacheComponents`: conserva la pantalla entre navegaciones (Activity) y la segunda práctica
  // abría con el resultado de la primera. Nada en la app usa `use cache`.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

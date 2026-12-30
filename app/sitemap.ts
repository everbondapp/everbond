import type { MetadataRoute } from "next";

const PAGES = ["", "/explore", "/bonds", "/map", "/wheel", "/styles", "/ranks", "/calls", "/launch", "/activate", "/docs", "/risks"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((path) => ({ url: `https://everbond.app${path}` }));
}

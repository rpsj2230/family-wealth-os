import type { MetadataRoute } from 'next';

/** A private family site: no search engine or crawler may read any page (each page and response also says noindex). */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', disallow: '/' }] };
}

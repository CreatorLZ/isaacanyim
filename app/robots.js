export default function robots() {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
    },
    sitemap: 'https://anyim.vercel.app/sitemap.xml',
  }
}

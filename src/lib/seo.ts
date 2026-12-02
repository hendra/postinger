export function blogJsonLd(post: { title: string; description: string; slug: string; datePublished: string; dateModified: string; image: string }) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Article", "headline": post.title, "description": post.description, "image": post.image, "datePublished": post.datePublished, "dateModified": post.dateModified, "author": { "@type": "Organization", "name": "Postinger.id", "url": "https://postinger.id" }, "publisher": { "@type": "Organization", "name": "Postinger.id", "logo": { "@type": "ImageObject", "url": "https://postinger.id/og-image.png" } }, "mainEntityOfPage": `https://postinger.id/blog/${post.slug}` },
      { "@type": "FAQPage", "mainEntity": [{ "@type": "Question", "name": `Bagaimana cara ${post.title.toLowerCase()}?`, "acceptedAnswer": { "@type": "Answer", "text": post.description } }] }
    ]
  };
}

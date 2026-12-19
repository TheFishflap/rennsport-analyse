declare module '*.md' {
  const page: { html: string; toc: { id: string; title: string }[]; source: string }
  export default page
}

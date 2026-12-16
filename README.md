# Links Capital Finder

Internal investor database for Links Global Partners: family offices, private equity, real estate and impact investors, with contacts, pipeline and deal matching.

- Front end: this single `index.html`, served by GitHub Pages.
- Data: Supabase project `links-investor-database` (eu-west-2). Row-level security limits all data to signed-in users with an `@linksglobalpartners.com` email. The key in the page is the public "publishable" key and grants no access on its own.

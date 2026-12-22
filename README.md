# Links Capital Finder

Internal investor database for Links Global Partners: family offices, private equity, real estate and impact investors, with contacts, pipeline and deal matching.

- Front end: static pages served by GitHub Pages. `index.html` + `app.js` (search, matching, panels), `crm.js` + `crm-data.js` (CRM screens), `security.js` (sign-in checks, Security page), `view.html` + `view.js` (document links). Third-party libraries are kept in `vendor/`, and the page rules (CSP) only allow scripts from this site.
- Data: Supabase project `links-investor-database` (eu-west-2). Row-level security limits all data to signed-in users with an `@linksglobalpartners.com` email. The key in the page is the public "publishable" key and grants no access on its own.

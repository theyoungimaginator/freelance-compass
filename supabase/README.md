# Database

All schema changes live in `supabase/migrations/` as plain SQL, applied in filename order.

Apply them to your own Supabase project with the Supabase CLI:

```
supabase link --project-ref oylwlkbgunmwvmdiuyta
supabase db push
```

or paste each file into the SQL editor of the Supabase dashboard.

Sample data is not a migration: after signing in, use "Load sample data" in the app.
It copies the sample workspace from `src/lib/sample.ts` into your own workspace through
the normal row-level security rules.

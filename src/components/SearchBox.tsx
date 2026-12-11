/** The search field in the admin header. Plain GET form, so it works without JavaScript too. */
export function SearchBox() {
  return (
    <form action="/admin/search" className="ml-auto lg:ml-0" role="search">
      <input
        type="search"
        name="q"
        placeholder="Search artists, works, shows…"
        aria-label="Search"
        className="w-44 rounded-full bg-white/80 px-4 py-2 text-sm ring-1 ring-black/5 placeholder:text-muted focus:bg-white focus:outline-none focus:ring-ink/30 xl:w-60"
      />
    </form>
  );
}

/** Consume a route request once after its metadata becomes available. Manual selections do not re-arm it. */
export class PlaybackRouteRequest {
  private query: string | undefined;
  private consumed = false;

  take<T extends { id: string }>(query: string, items: readonly T[]): T | undefined {
    if (query !== this.query) {
      this.query = query;
      this.consumed = false;
    }
    if (this.consumed) return;
    const id = new URLSearchParams(query).get('item');
    if (!id) { this.consumed = true; return; }
    const item = items.find(candidate => candidate.id === id);
    if (item) this.consumed = true;
    return item;
  }
}

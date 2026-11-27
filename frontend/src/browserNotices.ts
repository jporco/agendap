type Notice = { id: number; read: boolean };

/** A fresh cursor belongs to one authenticated page session, never to storage. */
export class BrowserNoticeCursor {
  private latest: number | null = null;
  private issued = 0;
  private applied = 0;

  beginRequest() {
    return ++this.issued;
  }

  receive<T extends Notice>(request: number, notes: T[]): T[] | null {
    if (request <= this.applied) return null;
    this.applied = request;
    const previous = this.latest;
    this.latest = notes.reduce((latest, note) => Math.max(latest, note.id), previous ?? 0);
    // Loading history is not receiving a new event. Keep it in the bell only.
    if (previous === null) return [];
    const ids = new Set<number>();
    return notes.filter(note => {
      if (note.id <= previous || note.read || ids.has(note.id)) return false;
      ids.add(note.id);
      return true;
    }).sort((a, b) => a.id - b.id);
  }
}

/** Keeps lines whole across chunks and drops any line longer than the cap. */
export class LineSplitter {
  private pending = '';
  private skipping = false;

  constructor(private readonly maxLine: number) {}

  push(chunk: string, onLine: (line: string) => void): void {
    let rest = chunk;
    for (;;) {
      const nl = rest.indexOf('\n');
      if (nl === -1) {
        if (!this.skipping) {
          this.pending += rest;
          if (this.pending.length > this.maxLine) {
            this.pending = '';
            this.skipping = true;
          }
        }
        return;
      }
      const piece = rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      if (this.skipping) {
        this.skipping = false;
      } else if (this.pending.length + piece.length <= this.maxLine) {
        onLine(this.pending + piece);
      }
      this.pending = '';
    }
  }
}

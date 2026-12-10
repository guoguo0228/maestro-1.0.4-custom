'use strict';
// One writer (Electron main); the transaction commits the event and its read
// boundary together. IDs, never message bodies, survive process restarts.
class UnreadLedger {
    constructor(db) {
        this.db = db;
        db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS streams (k TEXT PRIMARY KEY, seen_through INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, k TEXT NOT NULL, id TEXT NOT NULL, marker TEXT NOT NULL, UNIQUE(k,id)); CREATE INDEX IF NOT EXISTS events_marker ON events(k,marker);');
        this.addStream = db.prepare('INSERT OR IGNORE INTO streams(k) VALUES (?)');
        this.addEvent = db.prepare('INSERT OR IGNORE INTO events(k,id,marker) VALUES (?,?,?)');
        this.increment = db.prepare('UPDATE streams SET unread=unread+1 WHERE k=?');
        this.lookup = db.prepare('SELECT MAX(seq) AS n FROM events WHERE k=? AND marker=?');
        this.status = db.prepare('SELECT seen_through,unread FROM streams WHERE k=?');
        this.remaining = db.prepare('SELECT COUNT(*) AS n FROM events WHERE k=? AND seq>?');
        this.advance = db.prepare('UPDATE streams SET seen_through=?,unread=? WHERE k=?');
        this.sum = db.prepare('SELECT COALESCE(SUM(unread),0) AS n FROM streams');
    }
    transaction(fn) {
        this.db.exec('BEGIN IMMEDIATE');
        try { const result = fn(); this.db.exec('COMMIT'); return result; }
        catch (error) { this.db.exec('ROLLBACK'); throw error; }
    }
    add(key,id,marker,viewed) {
        return this.transaction(() => {
            this.addStream.run(key);
            const row=this.addEvent.run(key,id,marker);
            if (!row.changes) return false;
            this.increment.run(key);
            if (viewed) this.setBoundary(key, Number(row.lastInsertRowid));
            return true;
        });
    }
    setBoundary(key,seq) {
        const current=this.status.get(key);
        if (!current || current.seen_through >= seq) return false;
        this.advance.run(seq,this.remaining.get(key,seq).n,key);
        return true;
    }
    read(key,markers) {
        if (!markers.length || !this.status.get(key)?.unread) return false;
        let last=0;
        for (const marker of markers) last=Math.max(last,this.lookup.get(key,marker).n || 0);
        return last>0 && this.setBoundary(key,last);
    }
    total() { return this.sum.get().n; }
}
module.exports={UnreadLedger};

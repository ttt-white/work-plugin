package messages

import (
	"encoding/json"
	"work-messages/internal/sqlite"
)

// Earlier versions keyed direct messages by checkout and branch. Move only
// those rows. Keep the original sequence numbers and receipt pairs intact so
// paging, quoted replies and links to dispatched topics survive the upgrade.
func mergeBotDirectMessages(tx *sqlite.Tx) error {
	rows, err := tx.Query(`SELECT data FROM topics WHERE id GLOB 'dm_*' AND scope<>'/'`)
	if err != nil || len(rows.Values) == 0 {
		return err
	}
	aliases := map[string]string{}
	groups := map[string]bool{}
	for _, row := range rows.Values {
		var old BotConversation
		if err = json.Unmarshal(row[0].([]byte), &old); err != nil {
			return err
		}
		if old.Kind != "dm" {
			continue
		}
		dm := botDM(BotProfile{ID: old.ProfileID, Name: old.Title})
		if old.ID == dm.ID {
			continue
		}
		if !groups[dm.ID] {
			if err = saveBotTopic(tx, dm, nil); err != nil {
				return err
			}
			groups[dm.ID] = true
		}
		aliases[old.ID] = dm.ID
	}
	// An already-read reply in B may be newer than an unread reply in A.
	// A single max(read_seq) would silently mark A read. Track only the gaps
	// above the merged cursor until the user next opens that conversation.
	for id := range groups {
		aliases[id] = id
	}
	for id := range aliases {
		if _, err = tx.Execute(`INSERT OR IGNORE INTO merged_reads SELECT m.seq FROM messages m JOIN topics t ON t.id=m.topic WHERE t.id=? AND m.role<>'user' AND m.seq<=t.read_seq`, id); err != nil {
			return err
		}
	}
	for old, id := range aliases {
		if old == id {
			continue
		}
		if _, err = tx.Execute("UPDATE messages SET topic=? WHERE topic=?", id, old); err != nil {
			return err
		}
		if _, err = tx.Execute("DELETE FROM topics WHERE id=?", old); err != nil {
			return err
		}
	}
	for id := range groups {
		if _, err = tx.Execute(`UPDATE topics SET read_seq=(SELECT coalesce(min(CASE WHEN role<>'user' AND seq NOT IN (SELECT seq FROM merged_reads) THEN seq END)-1,max(seq),0) FROM messages WHERE topic=?) WHERE id=?`, id, id); err != nil {
			return err
		}
	}
	if _, err = tx.Execute(`DELETE FROM merged_reads WHERE seq IN (SELECT m.seq FROM messages m JOIN topics t ON t.id=m.topic WHERE m.seq<=t.read_seq)`); err != nil {
		return err
	}
	rows, err = tx.Query("SELECT receipt,data FROM message_mentions")
	if err != nil {
		return err
	}
	for _, row := range rows.Values {
		var mentions []BotMention
		if err = json.Unmarshal(row[1].([]byte), &mentions); err != nil {
			return err
		}
		changed := false
		for i, m := range mentions {
			if id, ok := aliases[m.ID]; ok && id != m.ID && m.Kind == "conversation" {
				mentions[i].ID = id
				changed = true
			}
		}
		if changed {
			data, e := json.Marshal(mentions)
			if e != nil {
				return e
			}
			if _, e = tx.Execute("UPDATE message_mentions SET data=? WHERE receipt=?", data, row[0]); e != nil {
				return e
			}
		}
	}
	return nil
}

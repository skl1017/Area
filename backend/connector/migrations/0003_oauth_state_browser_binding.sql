-- Hash of the nonce set in a cookie when the flow runs in a browser, checked at
-- the callback so the state cannot be completed from another browser (CSRF).
ALTER TABLE oauth_states ADD COLUMN browser_nonce_hash BYTEA;

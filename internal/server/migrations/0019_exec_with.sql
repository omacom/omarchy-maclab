-- The files a lab exec sent with its command (lab exec --with), a JSON
-- array of {name, sha256}: never their content.
ALTER TABLE exec_record ADD COLUMN with_files TEXT NOT NULL DEFAULT '[]';

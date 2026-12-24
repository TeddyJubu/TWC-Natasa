-- How two Lexicon answers are matched changed (docs/agents/lexicon.md, src/features/lexicon/normalise.ts): a mark that
-- is part of a letter in Bengali, Hindi, Japanese or Cyrillic is kept, where it used to be dropped and different words
-- came out the same. The stored keys were made the old way, so they go: a read works out the keys of an answer that has
-- none stored, and the next save of an answer stores its own. The answers themselves are untouched.
delete from lexicon_keys;

-- The questions an admin has since taken off a form, as JSON in the shape of `questions` (label, choices and all). The
-- answers already sent keep the stored value of a choice, not its words, so without this a removed pick-one question
-- read as internal codes in the CSV and under Answers. A form's questions removed before this have no words to keep.
-- A plain column add: no rebuild.
alter table custom_forms add column removed_questions text not null default '[]';

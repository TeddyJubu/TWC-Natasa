-- What an email's HTML layout knows of it besides its words (TWCN-19, the club's email template; src/server/email-layout.ts):
-- its kind, the person it is about (her initials in a round badge), the label of its button when its main link is a
-- bare address, or that it is a reply from admin Mail. JSON, checked when read; null for every row from before, which
-- renders in the layout without a badge.
alter table outbox add column look text check (look is null or (json_valid(look) and length(look) <= 1000));

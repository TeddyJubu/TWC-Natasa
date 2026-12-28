// The two account mails Better Auth sends at once (auth.server.ts), kept apart so the email layout's preview and tests
// read them as sent.

export const verificationText = (url: string) => `Welcome to The Women’s Collective!

Confirm your email address to finish creating your account. You’ll be asked for the password you chose:
${url}

If you didn’t sign up, you can ignore this email.
`;

export const resetText = (url: string) => `Someone asked to reset the password for your Women’s Collective account.

Choose a new password here (the link expires in an hour):
${url}

If it wasn’t you, ignore this email; your password stays the same.
`;

/** A draft account's (draft-accounts.ts): choosing a password from her own mailbox is how she accepts it. */
export const acceptDraftText = (url: string) => `The Women’s Collective has an account ready for you, filled in from your application. It is a private draft: it isn’t active and nobody else sees it until you accept it.

Choose a password to accept it (the link expires in an hour):
${url}

Your card stays private after that too, until you choose to show it to other members. If you don’t want an account, ignore this email.
`;

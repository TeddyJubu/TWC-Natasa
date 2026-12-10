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

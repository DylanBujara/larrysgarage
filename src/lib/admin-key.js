// The Upload page's publish password, stored only as a one-way scrambled check (PBKDF2-SHA256),
// so the password itself is not in this public repository. To change the password, ask Claude
// Code to make a new one. A Cloudflare secret named UPLOAD_PASSWORD, if set, is accepted instead.
export const ADMIN_KEY = { salt: 'f19423e3a47165673c510afda7afe748', iterations: 100000, hash: '111cb7c26b10a13a0f699abb1e99ca7d7fc58b166cfb94113ca613c5accb2087' };

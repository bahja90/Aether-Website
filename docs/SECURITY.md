# Security practice

Every change to this website follows this page. The server rules are held by `tests/security.test.js`, the headers by `tests/headers.test.js`. If a change makes one of those tests fail, fix the change, not the test.

To report a weakness, write to contact@aetherart.app (also in `/.well-known/security.txt`, which must be renewed before its `Expires` date).

## Rules for every change

1. **The server decides.** Never trust a size, type, title, count, price, status or "supporter" flag sent by a browser or by the app. Work it out again on the server, or don't use it.
2. **Check who is asking, every time.** Artist routes look the session up in the database and only touch rows with that artist's `id`. Admin routes sit behind Cloudflare Access and check the signed token again in the code. Missing configuration means "refused".
3. **Limits are atomic.** Count and check in one SQL statement (`countUp`, or `UPDATE … WHERE … RETURNING`). Reading first and writing later can be beaten by sending requests in parallel.
4. **Limit by network, not by address.** Use `visitor(request)`, which groups an IPv6 /64, and only trust `CF-Connecting-IP`.
5. **One-time things work once.** Codes and links are stored hashed, expire, and are claimed in the same statement that checks them.
6. **SQL values are always bound.** Never build SQL from input.
7. **Text from people is text.** Pages use `textContent`, never `innerHTML`. Names and titles go through `plainText`. Emails to an address nobody has confirmed never contain words the sender typed.
8. **Don't reveal who has an account.** Answers are the same for known and unknown addresses.
9. **Uploads stay private until reviewed.** The Observatory shows the real file, not a picture made by the sender. Only an approval publishes.
10. **Bound the work.** Read bodies with a maximum size, and put a limit on anything that stores a file, writes a row or sends an email.
11. **No secrets in the repository, logs or answers.** Secrets live in Cloudflare. Errors are logged on the server and answered with a plain sentence.
12. **No third-party code in pages.** The Content Security Policy allows our own files only. GitHub Actions are pinned to a full commit, and there are no npm dependencies. Adding either needs a reason in the pull request.

## "Support this art"

Whether someone is a supporter is decided in the Mac app from Apple's signed purchase record. The website must never offer a second way in: no unlock codes, no "is supporter" endpoint that trusts its caller. If the server ever has to know, it verifies Apple's signed transaction itself, including signature chain, bundle ID, product, environment and revocation.

## Before a pull request

- [ ] `npm test` passes, and a new route or limit has a test that tries to break it.
- [ ] New input has a type, a maximum length and a maximum rate.
- [ ] New data about people is described in `dist/privacy.html` and removed when the account is closed.
- [ ] Pages load with no Content Security Policy errors in the browser console.
- [ ] Recent attack reports for the parts being touched were looked up (OWASP Top 10, Cloudflare, GitHub Actions).

## Every three months

- Look for newer releases of the pinned GitHub Actions and read their advisories.
- Review who can sign in to Cloudflare, GitHub, Resend and the domain registrar. All use a passkey or two-factor sign-in.
- Check that the Access applications still cover the admin paths and every preview and old deployment address.
- Check the `Expires` date in `security.txt`.

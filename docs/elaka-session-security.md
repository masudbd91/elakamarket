# Elaka session security and compatibility

After successful OTP verification, the server issues the durable Elaka session token in an Elaka-specific HttpOnly cookie. HTTPS requests use a host-only `__Host-elaka_session_v1` cookie with `Secure`, `SameSite=None`, and `Path=/`; tRPC requests use `credentials: "include"`. The web client keeps no durable Elaka token in localStorage and does not send `x-elaka-session`.

Native Expo clients preserve the existing SecureStore behavior and continue sending `x-elaka-session`; the server accepts that header as a backward-compatible fallback. The OTP response still contains the token so native callers and existing tests retain their contract, but web code does not persist it.

Logout and account deletion revoke the database session and expire the Elaka cookie. Existing browser localStorage tokens are intentionally not migrated into a cookie: retaining or reading them would preserve the XSS-readable secret risk. Those users must verify OTP again. The server still accepts header tokens for native compatibility, so deployments should ensure native clients remain trusted and should remove that fallback in a future breaking release if all clients have migrated.

For local plain-HTTP development, browsers cannot honor `Secure`; the server therefore uses the same HttpOnly cookie with `SameSite=Lax` and `Secure=false`, named `elaka_local_elaka_session_v1`. Production HTTPS deployments always receive the Secure variant.

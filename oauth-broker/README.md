# Pokat OAuth Broker (Cloudflare Worker)

Pokat 데스크톱 앱이 각 서비스의 `Client Secret`을 앱 바이너리에 포함하지 않고도 브라우저 1클릭 OAuth 2.0 + PKCE 로그인을 처리할 수 있도록 돕는 무료 Cloudflare Worker 중계 서버입니다.

- 토큰 원문은 브라우저 URL이나 Worker 로그에 남기지 않고 짧은 수명(`120초`)의 HMAC 서명 티켓으로 로컬 루프백(`127.0.0.1`)에 전달됩니다.
- 교환된 토큰은 사용자의 Windows DPAPI 보안 금고에만 저장됩니다.

## 1. 설치 및 로그인

```powershell
cd oauth-broker
npm.cmd install
npx.cmd wrangler login
```

## 2. 필수 Secret 등록

```powershell
# 랜덤 32바이트 이상 서명 키 (필수)
npx.cmd wrangler secret put BROKER_HMAC_KEY

# Google Workspace (Gmail, Google Calendar, Google Drive)
npx.cmd wrangler secret put GOOGLE_CLIENT_ID
npx.cmd wrangler secret put GOOGLE_CLIENT_SECRET

# 선택: 추가 서비스
npx.cmd wrangler secret put MICROSOFT_CLIENT_ID
npx.cmd wrangler secret put MICROSOFT_CLIENT_SECRET
npx.cmd wrangler secret put GITHUB_CLIENT_ID
npx.cmd wrangler secret put GITHUB_CLIENT_SECRET
npx.cmd wrangler secret put DISCORD_CLIENT_ID
npx.cmd wrangler secret put DISCORD_CLIENT_SECRET
npx.cmd wrangler secret put NOTION_CLIENT_ID
npx.cmd wrangler secret put NOTION_CLIENT_SECRET
npx.cmd wrangler secret put SLACK_CLIENT_ID
npx.cmd wrangler secret put SLACK_CLIENT_SECRET
npx.cmd wrangler secret put TODOIST_CLIENT_ID
npx.cmd wrangler secret put TODOIST_CLIENT_SECRET
```

## 3. 배포

```powershell
npx.cmd wrangler deploy
```

배포 후 발급되는 주소(`https://pokat-oauth-broker.<서브도메인>.workers.dev`)를 기준으로 각 서비스 콘솔에 아래 Redirect URI를 등록하세요.

- Google: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/google`
- Microsoft: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/microsoft`
- GitHub: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/github`
- Discord: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/discord`
- Notion: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/notion`
- Slack: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/slack`
- Todoist: `https://pokat-oauth-broker.<서브도메인>.workers.dev/oauth/callback/todoist`

## 4. 로컬 검증

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run deploy:dry
```

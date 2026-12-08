# 공무원 시험 문제 생성기 (행정학 → 행정법 등으로 확장)

행정학 목차에서 범위를 고르면 AI가 **새 4지선다 문항과 해설**을 만들고, **다른 모델이 검증**합니다.
마음에 드는 문항은 저장해 두고 나중에 다시 풀어 볼 수 있습니다.

## 구조: 서버도, DB도 없습니다

```
GitHub Pages (사이트 파일만)          ← 배포자는 GitHub에 올리기만 함
   │
사용자 브라우저 ─ 구글 로그인 ──────▶ 사용자 본인 Google Drive
   │                                   └ ‘공무원 시험 문제 생성기’ 폴더
   │                                       ├ questions.json  (내 문제함)
   │                                       └ settings.json   (AI 연결·모델 선택)
   └─ 문제 생성·검증 ────────────────▶ Gemini / OpenRouter / Groq / Mistral / Cloudflare (사용자 본인 키)
```

- **배포자**: GitHub에 코드를 올리고, Google Cloud에서 로그인용 *클라이언트 ID* 하나만 만듭니다. 비용은 없습니다.
- **사용자**: 사이트에 접속해 구글 로그인을 하고, 처음 한 번 AI를 연결합니다. 저장한 문제와 AI 설정은 **본인 Drive**에 들어가므로 다른 기기에서 로그인해도 그대로 이어집니다.
- 배포자는 사용자의 문제나 키를 볼 수 없습니다. 보관할 서버 자체가 없기 때문입니다.
- Drive 권한은 `drive.file`(이 앱이 만든 파일만 접근)이라 사용자의 다른 파일은 보거나 바꿀 수 없습니다.

### 사용자가 연결하는 AI
| 제공자 | 연결 방법 | 특징 |
|---|---|---|
| **Google Gemini** (추천) | 「Google AI Studio 열기」 → 키 만들기 → 「붙여넣기」 | 무료 키, 한국어 품질 좋음, **Google 검색으로 법령 확인** |
| **OpenRouter** | 「OpenRouter로 연결하기」 버튼 한 번 | 여러 회사 모델. 무료 모델은 하루 요청 수 제한 |
| **Groq** | 「Groq 콘솔 열기」 → 키 만들기 → 「붙여넣기」 | 매우 빠름, 무료 플랜 |
| **Mistral AI** | 「Mistral 콘솔 열기」 → 무료 Experiment 플랜 → 키 만들기 | 무료(초당 1회). 무료 플랜 요청은 학습에 쓰일 수 있음 |
| **Cloudflare Workers AI** | 계정 ID + 「Workers AI」 템플릿 토큰 | 하루 10,000 뉴런 무료. **배포자가 중계 Worker를 올려야 사용 가능**(아래 4) |

- 모델은 제공자마다 가성비 좋은 추천 모델 2~4개만 보여 줍니다. 다른 모델은 「다른 모델 ID 직접 입력」으로 쓸 수 있습니다.
- Gemini 키는 앞글자를 검사하지 않습니다. 새로 만든 키가 `AQ.`로 시작해도 정상입니다.

- 「다른 기기에서도 자동 연결」을 켜 두면(기본값) 키가 본인 Drive의 settings.json에도 저장됩니다. 끄면 그 브라우저에만 남습니다.
- 사용량 탭에서 오늘 남은 한도와 최근 14일 사용량을 볼 수 있습니다.

---

## 배포자 설정 (한 번만, 약 15분)

### 0. 설정 없이 화면만 보기
```bash
npm install
npm run demo        # http://localhost:5173 — 가짜 로그인·샘플 문항
```

### 1. GitHub 저장소 만들기
1. GitHub에서 새 저장소를 만듭니다. 예: `gongmuwon-quiz`, Public.
2. 이 폴더의 파일을 모두 올립니다. `node_modules`는 빼고 올리세요. 웹에서 드래그해 올려도 되고, `git push`를 써도 됩니다.
3. 저장소 **Settings › Pages › Build and deployment › Source**를 **GitHub Actions**로 바꿉니다.

배포되면 사이트 주소는 `https://<내아이디>.github.io/<저장소이름>/`이 됩니다. 아래 단계에서 이 주소를 씁니다.

### 2. Google 로그인용 클라이언트 ID 만들기 (Google Cloud 콘솔)
<https://console.cloud.google.com> 에서 진행합니다.

1. 상단에서 **새 프로젝트**를 만듭니다. 예: `gongmuwon-quiz`
2. **API 및 서비스 › 라이브러리**에서 **Google Drive API**를 검색해 **사용 설정**합니다.
3. **Google 인증 플랫폼**(OAuth 동의 화면)으로 갑니다.
   - **브랜딩**: 앱 이름(예: 공무원 시험 문제 생성기)과 지원 이메일을 넣습니다.
   - **대상**: **외부**를 고릅니다.
   - **데이터 액세스 › 범위 추가**: `.../auth/drive.file`을 체크합니다. `openid`, `email`, `profile`은 기본으로 들어 있습니다.
4. **클라이언트 › 클라이언트 만들기**로 갑니다.
   - 유형: **웹 애플리케이션**
   - **승인된 JavaScript 원본**: `https://<내아이디>.github.io`, `http://localhost:5173`
   - **승인된 리디렉션 URI**: `https://<내아이디>.github.io/<저장소이름>/`, `http://localhost:5173/` (끝의 `/`까지 정확히)
   - 만들면 나오는 **클라이언트 ID**(`…apps.googleusercontent.com`)를 복사합니다. 이 값은 비밀이 아닙니다.
5. **대상 › 앱 게시**를 눌러 상태를 **프로덕션**으로 바꿉니다.
   - **테스트** 상태로 두면 등록한 테스트 사용자(최대 100명)만 로그인할 수 있고, 7일마다 다시 동의해야 합니다.
   - 이 앱은 민감하지 않은 권한(`drive.file`)만 쓰므로 Google 앱 심사가 필수는 아닙니다.

### 3. 클라이언트 ID를 GitHub에 등록하고 배포
1. 저장소 **Settings › Secrets and variables › Actions › Variables** 탭에서 **New repository variable**을 누릅니다.
   - Name: `GOOGLE_CLIENT_ID`, Value: 복사한 클라이언트 ID
2. **Actions** 탭에서 *Deploy to GitHub Pages* → **Run workflow**를 누릅니다. 이후에는 `main`에 올릴 때마다 자동으로 배포됩니다.
3. 몇 분 뒤 `https://<내아이디>.github.io/<저장소이름>/`에 접속해 로그인되는지 확인합니다.

### 4. (선택) Cloudflare Workers AI 중계 — 약 5분
Cloudflare API는 브라우저에서 직접 부르는 것(CORS)을 막아 두어서, 중간에서 전달만 하는 작은 Worker가 하나 필요합니다.
사용자의 토큰은 요청마다 지나갈 뿐 저장되지 않고, AI 사용료·한도는 각 사용자 본인 Cloudflare 계정에서 차감됩니다.
1. Cloudflare 대시보드 › **Workers & Pages** › **Create** › *Hello World* Worker 만들기 → **Edit code**에서 내용을 지우고 `relay/cloudflare-ai-relay.js`를 붙여넣은 뒤 **Deploy**.
2. Worker **Settings › Variables and Secrets**에 `ALLOWED_ORIGINS` = `https://<내아이디>.github.io` 추가(끝에 `/` 없이).
3. Worker 주소(예: `https://quiz-ai-relay.<이름>.workers.dev`)를 복사해 GitHub 저장소 **Variables**에 `CF_RELAY_URL`로 추가.
4. **Actions**에서 다시 배포하면 「AI 연결」에 Cloudflare 입력란이 열립니다. 설정하지 않으면 Cloudflare 카드에 ‘중계 서버 미설정’ 안내만 보입니다.

### 로컬에서 실행 (선택)
```bash
cp .env.example .env        # VITE_GOOGLE_CLIENT_ID= 에 클라이언트 ID 입력
npm install
npm run dev                 # http://localhost:5173
npm test                    # AI 호출·Drive 동기화 테스트
```

### 자주 나는 오류
| 메시지 | 원인 |
|---|---|
| `redirect_uri_mismatch` | 2-4의 리디렉션 URI가 실제 주소와 다름(끝 `/`, 저장소 이름 대소문자 확인) |
| `access_blocked` / 테스트 사용자 아님 | 2-5에서 앱을 게시하지 않음 |
| ‘Drive 다시 연결’이 계속 뜸 | 2-2의 Google Drive API를 사용 설정하지 않았거나, 로그인 때 Drive 체크를 해제함 |
| Gemini `ACCESS_TOKEN_TYPE_UNSUPPORTED` | 새 `AQ.` 키를 Google이 일부 계정에서 아직 받지 않음(앱 문제 아님). AI Studio에서 키를 다시 만들거나 다른 AI를 함께 연결 |

---

## 저장과 동기화
- 저장한 문제는 먼저 이 브라우저에 저장되고, 곧바로 Drive와 동기화됩니다.
- 여러 기기에서 쓰면 문항별로 더 최근에 바뀐 쪽이 남고, 삭제한 문항은 다른 기기에서도 지워집니다.
- 로그인은 1시간마다 만료됩니다. 다시 접속하면 화면 이동 한 번으로 자동 갱신됩니다. 갱신에 실패하면 상단에 **Drive 다시 연결**이 뜨고, 그동안 저장한 문제는 연결 후 합쳐집니다.
- 문제함의 **백업 파일 받기 / 백업 불러오기**로 JSON 파일 백업과 복원이 가능합니다.

## 검증 절차
1. **블라인드 풀이**: 검증 모델이 정답을 모르는 상태로 풉니다. 출제자 정답과 다르면 *수정 필요*로 분류합니다.
2. **검수**: 정답 유일성, 사실관계·현행 법령, 해설 일치, 출제범위, 표현 5개 항목을 점검합니다.
3. **Google 검색 근거**: 검증 모델이 Gemini일 때 법령 현행 여부를 검색으로 확인합니다.
4. **사람 확인**: 문제함에서 ‘직접 확인 완료’를 표시합니다.

## 과목 추가하기 (예: 행정법)
`src/subjects/public-administration.ts`를 복사해 목차·`guidance`·`keyLaws`를 채운 뒤, `src/subjects/index.ts`에서 `enabled: true`로 바꿉니다.

## 폴더 구조
```
.github/workflows/deploy.yml   GitHub Pages 자동 배포
src/
  subjects/          과목별 목차(출제 범위)
  lib/
    config.ts        배포 설정(클라이언트 ID, 데모 모드)
    google.ts        구글 로그인(페이지 이동 방식, 자동 갱신)
    drive.ts         Google Drive 파일 읽기/쓰기
    library.ts       내 문제함(로컬 우선 + Drive 동기화·병합)
    settings.ts      AI 키·모델 설정(+ Drive 동기화)
    providers.ts     Gemini·OpenRouter·Groq·Mistral·Cloudflare 호출, 추천 모델, OpenRouter 1클릭 연결
    usage.ts         사용량 기록·한도 계산
    prompts.ts / ai.ts  출제·검증 프롬프트와 흐름
  components/        화면들
```

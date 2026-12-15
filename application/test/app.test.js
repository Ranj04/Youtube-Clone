"use strict";

process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "test-session-secret-at-least-32-characters-long";

const assert = require("node:assert/strict");
const { before, beforeEach, test } = require("node:test");
const bcrypt = require("bcrypt");
const request = require("supertest");

const dbPath = require.resolve("../helpers/db");
const queryCalls = [];
let queryHandler;

const dbMock = {
  query(sql, params) {
    queryCalls.push({ sql, params });
    return queryHandler(sql, params);
  },
};

// Install the database double before loading the app or any route module.
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: dbMock,
  children: [],
  paths: [],
};

const app = require("../app");

const PASSWORD = "ValidPass1";
let passwordHash;

before(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, 4);
});

beforeEach(() => {
  queryCalls.length = 0;
  queryHandler = async () => [[]];
});

function csrfToken(response) {
  const csrfCookie = (response.headers["set-cookie"] || []).find((cookie) =>
    cookie.startsWith("_csrf=")
  );
  assert.ok(csrfCookie, "response should set a CSRF cookie");
  assert.match(csrfCookie, /^_csrf=s%3A/, "CSRF cookie should be signed");
  const field = response.text.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(field, "page should embed the CSRF token in a form");
  return field[1];
}

async function loginAgent() {
  queryHandler = async (sql) => {
    if (sql.includes("SELECT id, username, password FROM Users")) {
      return [[{ id: 42, username: "alice", password: passwordHash }]];
    }
    return [[]];
  };

  const agent = request.agent(app);
  const page = await agent.get("/users/login").expect(200);
  const token = csrfToken(page);
  const login = await agent
    .post("/users/login")
    .type("form")
    .send({ _csrf: token, username: "  alice  ", password: PASSWORD })
    .expect(302)
    .expect("Location", "/");

  const sessionCookie = (login.headers["set-cookie"] || []).find((cookie) =>
    cookie.startsWith("session=")
  );
  assert.ok(sessionCookie, "login should set a session cookie");
  assert.match(decodeURIComponent(sessionCookie), /^session=s:/);

  const lookup = queryCalls.find(({ sql }) =>
    sql.includes("SELECT id, username, password FROM Users")
  );
  assert.deepEqual(lookup.params, ["alice"]);

  return { agent, token };
}

test("public pages render and unknown paths produce a stack-free 404", async () => {
  for (const path of ["/", "/posts", "/users/login", "/users/register"]) {
    await request(app).get(path).expect(200);
  }

  const missing = await request(app).get("/definitely-not-here").expect(404);
  assert.match(missing.text, /Error 404/);
  assert.doesNotMatch(missing.text, /node_modules|\n\s*at\s/);
});

test("protected post creation rejects missing, legacy, and unsigned cookies", async () => {
  await request(app)
    .get("/posts/create")
    .expect(302)
    .expect("Location", "/users/login");

  await request(app)
    .get("/posts/create")
    .set("Cookie", "userId=1")
    .expect(302)
    .expect("Location", "/users/login");

  const unsigned = encodeURIComponent(
    `j:${JSON.stringify({ uid: 1, name: "forged", iat: Date.now() })}`
  );
  await request(app)
    .get("/posts/create")
    .set("Cookie", `session=${unsigned}`)
    .expect(302)
    .expect("Location", "/users/login");
});

test("login POST requires a matching CSRF token", async () => {
  const response = await request(app)
    .post("/users/login")
    .type("form")
    .send({ username: "alice", password: PASSWORD })
    .expect(403);

  assert.match(response.text, /Invalid CSRF token/);
  assert.equal(queryCalls.length, 0);
});

test("a forged unsigned CSRF cookie is rejected even when the body matches it", async () => {
  await request(app)
    .post("/users/login")
    .set("Cookie", "_csrf=attacker-chosen-token")
    .type("form")
    .send({ _csrf: "attacker-chosen-token", username: "alice", password: PASSWORD })
    .expect(403);
  assert.equal(queryCalls.length, 0);
});

test("state-changing POSTs without a body are rejected as CSRF failures", async () => {
  for (const path of ["/users/login", "/users/logout", "/posts/create", "/posts/1/comments"]) {
    const response = await request(app).post(path).expect(403);
    assert.match(response.text, /Invalid CSRF token/);
  }
});

test("successful login authenticates creation and stores raw text with the user id", async () => {
  const { agent, token } = await loginAgent();
  await agent.get("/posts/create").expect(200);

  let insertedParams;
  queryHandler = async (sql, params) => {
    if (sql.startsWith("INSERT INTO Posts")) {
      insertedParams = params;
      return [{ insertId: 77 }];
    }
    return [[]];
  };

  await agent
    .post("/posts/create")
    .type("form")
    .send({
      _csrf: token,
      title: "  Rock & Roll  ",
      video_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      description: "  Fish & Chips  ",
    })
    .expect(302)
    .expect("Location", "/posts/77");

  assert.deepEqual(insertedParams, [
    42,
    "Rock & Roll",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
    "Fish & Chips",
  ]);
});

test("raw ampersands are escaped exactly once when rendered", async () => {
  queryHandler = async () => [[{
    id: 1,
    title: "Rock & Roll",
    video_url: "https://www.youtube.com/embed/dQw4w9WgXcQ",
    description: "Fish & Chips",
    author: "alice",
  }]];

  const response = await request(app).get("/posts").expect(200);
  assert.match(response.text, /Rock &amp; Roll/);
  assert.match(response.text, /Fish &amp; Chips/);
  assert.doesNotMatch(response.text, /&amp;amp;/);
});

test("registration rejects short usernames, weak passwords, and invalid email", async (t) => {
  const agent = request.agent(app);
  const page = await agent.get("/users/register").expect(200);
  const token = csrfToken(page);
  const cases = [
    {
      name: "short username",
      body: { username: "ab", password: PASSWORD, email: "a@example.com" },
    },
    {
      name: "weak password",
      body: { username: "alice", password: "alllowercase", email: "a@example.com" },
    },
    {
      name: "invalid email",
      body: { username: "alice", password: PASSWORD, email: "not-an-email" },
    },
  ];

  for (const validationCase of cases) {
    await t.test(validationCase.name, async () => {
      const response = await agent
        .post("/users/register")
        .type("form")
        .send({ _csrf: token, ...validationCase.body })
        .expect(400);
      assert.match(response.text, /Error 400/);
    });
  }

  assert.equal(queryCalls.length, 0);
});

test("post creation canonicalizes every supported share URL", async () => {
  const { agent, token } = await loginAgent();
  const inserts = [];
  let insertId = 1;
  queryHandler = async (sql, params) => {
    if (sql.startsWith("INSERT INTO Posts")) {
      inserts.push(params);
      return [{ insertId: insertId++ }];
    }
    return [[]];
  };

  const cases = [
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ"],
    ["https://youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ"],
    ["https://youtube.com/embed/dQw4w9WgXcQ", "https://youtube.com/embed/dQw4w9WgXcQ"],
    ["https://youtube-nocookie.com/embed/dQw4w9WgXcQ", "https://youtube-nocookie.com/embed/dQw4w9WgXcQ"],
    ["https://vimeo.com/123456789", "https://player.vimeo.com/video/123456789"],
    ["https://player.vimeo.com/video/123456789", "https://player.vimeo.com/video/123456789"],
    ["https://www.dailymotion.com/video/x8abcdef", "https://www.dailymotion.com/embed/video/x8abcdef"],
    ["https://www.dailymotion.com/embed/video/x8abcdef", "https://www.dailymotion.com/embed/video/x8abcdef"],
  ];

  for (const [input] of cases) {
    await agent
      .post("/posts/create")
      .type("form")
      .send({ _csrf: token, title: "Video", video_url: input, description: "" })
      .expect(302);
  }

  assert.deepEqual(inserts.map((params) => params[2]), cases.map((entry) => entry[1]));
});

test("post creation rejects non-allowlisted paths and malformed IDs", async () => {
  const { agent, token } = await loginAgent();
  queryCalls.length = 0;
  queryHandler = async () => {
    throw new Error("invalid URLs must not query the database");
  };

  const invalidUrls = [
    "https://example.com/embed/dQw4w9WgXcQ",
    "https://www.youtube.com/channel/dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=too-short",
    "https://vimeo.com/not-a-number",
    "https://www.dailymotion.com/video/bad_id",
  ];

  for (const videoUrl of invalidUrls) {
    const response = await agent
      .post("/posts/create")
      .type("form")
      .send({ _csrf: token, title: "Video", video_url: videoUrl })
      .expect(400);
    assert.match(response.text, /Error 400/);
  }

  assert.equal(queryCalls.length, 0);
});

test("route error pages show their plain status local", async () => {
  const response = await request(app).get("/posts/not-an-integer").expect(400);
  assert.match(response.text, /Invalid video ID/);
  assert.match(response.text, /Error 400/);
});

test("GET logout preserves the session while CSRF-protected POST logout clears it", async () => {
  const { agent, token } = await loginAgent();

  const getLogout = await agent
    .get("/users/logout")
    .expect(302)
    .expect("Location", "/");
  assert.ok(!(getLogout.headers["set-cookie"] || []).some((cookie) => cookie.startsWith("session=")));
  await agent.get("/posts/create").expect(200);

  await agent.post("/users/logout").type("form").send({}).expect(403);
  await agent.get("/posts/create").expect(200);

  const postLogout = await agent
    .post("/users/logout")
    .type("form")
    .send({ _csrf: token })
    .expect(302)
    .expect("Location", "/");
  assert.ok((postLogout.headers["set-cookie"] || []).some((cookie) =>
    cookie.startsWith("session=") && cookie.includes("Expires=Thu, 01 Jan 1970")
  ));

  await agent
    .get("/posts/create")
    .expect(302)
    .expect("Location", "/users/login");
});

// Keep this test last: it exhausts the shared login rate limiter.
test("login attempts with a valid CSRF token are rate limited per IP", async () => {
  const agent = request.agent(app);
  const page = await agent.get("/users/login").expect(200);
  const token = csrfToken(page);
  const statuses = [];
  for (let i = 0; i < 25; i++) {
    const response = await agent
      .post("/users/login")
      .type("form")
      .send({ _csrf: token, username: "nobody", password: "WrongPass1" });
    statuses.push(response.status);
  }
  assert.ok(statuses.includes(401), "early attempts reach the login handler");
  assert.equal(statuses.at(-1), 429, "later attempts are rejected with 429");
});

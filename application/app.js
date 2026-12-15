"use strict";

const express = require("express");
const path = require("path");
const crypto = require("crypto");
const cookieParser = require("cookie-parser");
const logger = require("morgan");
const exphbs = require("express-handlebars");
const createError = require("http-errors");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");

// Import routes
const indexRouter = require("./routes/index");
const usersRouter = require("./routes/users");
const postsRouter = require("./routes/posts");

// Import middleware
const { requireAuth, loadUser } = require("./middleware/auth");
const { resolveSessionSecret, isProduction } = require("./helpers/session");

// Fails closed (throws) in production when SESSION_SECRET is missing
const sessionSecret = resolveSessionSecret();

const app = express();

// Trust Railway's proxy (required for secure cookies and correct IP detection)
app.set("trust proxy", 1);

// View engine setup
const hbs = exphbs.create({
  extname: ".hbs",
  defaultLayout: "layout",
  layoutsDir: path.join(__dirname, "views/layouts"),
});
app.engine("hbs", hbs.engine);
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "hbs");

// Security headers. frame-src must match the video hosts allowed in routes/posts.js.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:"],
        frameSrc: [
          "https://www.youtube.com",
          "https://youtube.com",
          "https://www.youtube-nocookie.com",
          "https://player.vimeo.com",
          "https://www.dailymotion.com",
        ],
        formAction: ["'self'"],
        upgradeInsecureRequests: isProduction() ? [] : null,
      },
    },
    // YouTube embeds fail without a Referer header, so don't use "no-referrer"
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  })
);

// Middleware
app.use(logger("dev"));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser(sessionSecret));
app.use(loadUser);

// Static files
app.use("/public", express.static(path.join(__dirname, "public")));

// CSRF Protection using Double Submit Cookie pattern
const CSRF_COOKIE_NAME = "_csrf";
const CSRF_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProduction(),
  sameSite: "strict",
  signed: true, // signed with SESSION_SECRET so a sibling subdomain can't plant a known token
  maxAge: 24 * 60 * 60 * 1000, // 24 hours
};

// Generate CSRF token and set cookie
app.use((req, res, next) => {
  // Generate token if not exists
  let token = req.signedCookies[CSRF_COOKIE_NAME];
  if (typeof token !== "string" || !token) {
    token = crypto.randomBytes(32).toString("hex");
    res.cookie(CSRF_COOKIE_NAME, token, CSRF_COOKIE_OPTIONS);
  }

  // Attach token getter to request and expose it to every view (layout forms)
  req.csrfToken = () => token;
  res.locals.csrfToken = token;
  next();
});

// CSRF validation middleware for POST requests
const validateCsrf = (req, res, next) => {
  if (req.method === "POST") {
    const cookieToken = req.signedCookies[CSRF_COOKIE_NAME];
    const bodyToken = req.body ? req.body._csrf : undefined;

    if (typeof cookieToken !== "string" || !cookieToken || cookieToken !== bodyToken) {
      return res.status(403).render("error", {
        title: "Error",
        message: "Invalid CSRF token. Please refresh the page and try again.",
      });
    }
  }
  next();
};

// Apply CSRF validation to state-changing routes (before rate limiting, so
// tokenless cross-site POSTs cannot use up a client's login attempts)
app.use("/users/register", validateCsrf);
app.use("/users/login", validateCsrf);
app.use("/users/logout", validateCsrf);
app.use("/posts/create", validateCsrf);
app.use("/posts/:id/comments", validateCsrf);

// Rate limit login and registration attempts per client IP (POST only)
function authRateLimiter(windowMs, limit) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: (req) => req.method !== "POST",
    handler: (req, res) => {
      res.status(429).render("error", {
        title: "Error",
        status: 429,
        message: "Too many attempts. Please wait a few minutes and try again.",
      });
    },
  });
}
app.use("/users/login", authRateLimiter(15 * 60 * 1000, 20));
app.use("/users/register", authRateLimiter(60 * 60 * 1000, 20));

// Make auth middleware available
app.set("requireAuth", requireAuth);

// Routes
app.use("/", indexRouter);
app.use("/users", usersRouter);
app.use("/posts", postsRouter);

// Catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// Error handler
app.use(function (err, req, res, next) {
  // Only expose error details when NODE_ENV is explicitly "development"
  // (Express treats an unset NODE_ENV as development, so check it directly)
  const isDev = process.env.NODE_ENV === "development";
  const status = err.status || 500;

  res.locals.message = isDev || status < 500 ? err.message : "Something went wrong.";
  res.locals.error = isDev ? err : {};
  res.locals.showStack = isDev;
  res.locals.status = status;

  res.status(status);
  res.render("error", { title: "Error" });
});

module.exports = app;

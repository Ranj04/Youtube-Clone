"use strict";

const createError = require("http-errors");
const { readSession } = require("../helpers/session");

/**
 * Middleware to load the signed session (if any)
 * Sets req.user to { id, username } or null and exposes it to views
 */
function loadUser(req, res, next) {
  req.user = readSession(req);
  res.locals.userId = req.user ? req.user.id : null;
  res.locals.username = req.user ? req.user.username : null;
  res.locals.isAuthenticated = Boolean(req.user);
  next();
}

/**
 * Middleware to require authentication
 * Redirects to login page if user is not authenticated
 */
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.redirect("/users/login");
  }
  next();
}

/**
 * Middleware to require authentication for API routes
 * Returns 401 error if user is not authenticated
 */
function requireAuthAPI(req, res, next) {
  if (!req.user) {
    return next(createError(401, "Authentication required"));
  }
  next();
}

module.exports = {
  requireAuth,
  requireAuthAPI,
  loadUser,
};

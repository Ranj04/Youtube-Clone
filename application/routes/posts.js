"use strict";

const express = require("express");
const router = express.Router();
const validator = require("validator");
const db = require("../helpers/db");
const PostError = require("../helpers/error/PostError");
const { requireAuth } = require("../middleware/auth");

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d+$/;
const DAILYMOTION_ID = /^[A-Za-z0-9]+$/;

// Validate supported player URLs and return an iframe-safe canonical URL.
function isValidVideoUrl(url) {
  try {
    const parsedUrl = new URL(url);
    const host = parsedUrl.hostname.toLowerCase();

    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.port ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      return null;
    }

    if (host === "youtu.be") {
      const match = parsedUrl.pathname.match(/^\/([^/]+)\/?$/);
      return match && YOUTUBE_ID.test(match[1])
        ? `https://www.youtube.com/embed/${match[1]}`
        : null;
    }

    if (host === "youtube.com" || host === "www.youtube.com") {
      if (parsedUrl.pathname === "/watch") {
        const id = parsedUrl.searchParams.get("v");
        return id && YOUTUBE_ID.test(id)
          ? `https://www.youtube.com/embed/${id}`
          : null;
      }

      const match = parsedUrl.pathname.match(/^\/(shorts|embed)\/([^/]+)\/?$/);
      if (!match || !YOUTUBE_ID.test(match[2])) {
        return null;
      }
      return match[1] === "shorts"
        ? `https://www.youtube.com/embed/${match[2]}`
        : url;
    }

    if (host === "youtube-nocookie.com" || host === "www.youtube-nocookie.com") {
      const match = parsedUrl.pathname.match(/^\/embed\/([^/]+)\/?$/);
      return match && YOUTUBE_ID.test(match[1]) ? url : null;
    }

    if (host === "vimeo.com" || host === "www.vimeo.com") {
      const match = parsedUrl.pathname.match(/^\/(\d+)\/?$/);
      return match && VIMEO_ID.test(match[1])
        ? `https://player.vimeo.com/video/${match[1]}`
        : null;
    }

    if (host === "player.vimeo.com") {
      const match = parsedUrl.pathname.match(/^\/video\/(\d+)\/?$/);
      return match && VIMEO_ID.test(match[1]) ? url : null;
    }

    if (host === "www.dailymotion.com") {
      const match = parsedUrl.pathname.match(/^\/(video|embed\/video)\/([^/]+)\/?$/);
      if (!match || !DAILYMOTION_ID.test(match[2])) {
        return null;
      }
      return match[1] === "video"
        ? `https://www.dailymotion.com/embed/video/${match[2]}`
        : url;
    }

    return null;
  } catch {
    return null;
  }
}

// GET all posts (videos)
router.get("/", async function (req, res, next) {
  try {
    const [posts] = await db.query(
      `SELECT p.id, p.title, p.video_url, p.description, p.created_at,
              u.username as author
       FROM Posts p
       JOIN Users u ON p.user_id = u.id
       ORDER BY p.created_at DESC`
    );

    res.render("posts", {
      title: "Videos",
      posts,
      username: req.user ? req.user.username : null,
    });
  } catch (error) {
    // If database is not ready, still render the page with empty posts
    console.error("Database error:", error.message);
    res.render("posts", {
      title: "Videos",
      posts: [],
      username: req.user ? req.user.username : null,
      dbError: true,
    });
  }
});

// GET create post page
router.get("/create", requireAuth, function (req, res, next) {
  res.render("create-post", {
    title: "Post Video",
    username: req.user ? req.user.username : null,
    csrfToken: req.csrfToken ? req.csrfToken() : "",
  });
});

// POST create new post
router.post("/create", async function (req, res, next) {
  try {
    if (!req.user) {
      throw new PostError("You must be logged in to post", "/users/login", 401);
    }

    const { title, video_url, description } = req.body;

    if (!title || !video_url) {
      throw new PostError("Title and video URL are required", "/posts/create", 400);
    }

    // Store raw text and rely on Handlebars' normal {{ }} output escaping.
    const sanitizedTitle = validator.trim(title);
    const sanitizedDescription = description ? validator.trim(description) : "";
    const submittedVideoUrl = validator.trim(video_url);

    // Validate title length
    if (!validator.isLength(sanitizedTitle, { min: 1, max: 255 })) {
      throw new PostError("Title must be between 1 and 255 characters", "/posts/create", 400);
    }

    // Validate description length
    if (sanitizedDescription && !validator.isLength(sanitizedDescription, { max: 5000 })) {
      throw new PostError("Description must be less than 5000 characters", "/posts/create", 400);
    }

    // Validate video URL
    if (!validator.isURL(submittedVideoUrl, { protocols: ["https"], require_protocol: true })) {
      throw new PostError("Please enter a valid HTTPS video URL", "/posts/create", 400);
    }

    const normalizedVideoUrl = isValidVideoUrl(submittedVideoUrl);
    if (!normalizedVideoUrl) {
      throw new PostError("Video URL must be from YouTube, Vimeo, or Dailymotion", "/posts/create", 400);
    }

    const [result] = await db.query(
      "INSERT INTO Posts (user_id, title, video_url, description) VALUES (?, ?, ?, ?)",
      [req.user.id, sanitizedTitle, normalizedVideoUrl, sanitizedDescription]
    );

    res.redirect(`/posts/${result.insertId}`);
  } catch (error) {
    if (error instanceof PostError) {
      const status = error.getStatus();
      res.status(status).render("error", {
        title: "Error",
        message: error.getMessage(),
        status,
      });
    } else if (error.code === "ECONNREFUSED" || error.code === "ER_ACCESS_DENIED_ERROR" || error.code === "ENOTFOUND") {
      console.error("Database connection error:", error.message);
      res.status(503).render("error", {
        title: "Error",
        message: "Unable to connect to the database. Please try again later.",
        status: 503,
      });
    } else {
      console.error("Post creation error:", error.message);
      res.status(500).render("error", {
        title: "Error",
        message: "An error occurred while creating the video. Please try again.",
        status: 500,
      });
    }
  }
});

// GET single post with comments
router.get("/:id", async function (req, res, next) {
  try {
    const postId = req.params.id;

    // Validate post ID is a number
    if (!validator.isInt(postId, { min: 1 })) {
      throw new PostError("Invalid video ID", "/posts", 400);
    }

    const [posts] = await db.query(
      `SELECT p.id, p.title, p.video_url, p.description, p.created_at,
              u.username as author
       FROM Posts p
       JOIN Users u ON p.user_id = u.id
       WHERE p.id = ?`,
      [postId]
    );

    if (posts.length === 0) {
      throw new PostError("Video not found", "/posts", 404);
    }

    const [comments] = await db.query(
      `SELECT c.id, c.comment_text, c.created_at, u.username
       FROM Comments c
       JOIN Users u ON c.user_id = u.id
       WHERE c.post_id = ?
       ORDER BY c.created_at DESC`,
      [postId]
    );

    res.render("view-post", {
      title: posts[0].title,
      post: posts[0],
      comments,
      username: req.user ? req.user.username : null,
      userId: req.user ? req.user.id : null,
      csrfToken: req.csrfToken ? req.csrfToken() : "",
    });
  } catch (error) {
    if (error instanceof PostError) {
      const status = error.getStatus();
      res.status(status).render("error", {
        title: "Error",
        message: error.getMessage(),
        status,
      });
    } else if (error.code === "ECONNREFUSED" || error.code === "ER_ACCESS_DENIED_ERROR" || error.code === "ENOTFOUND") {
      console.error("Database connection error:", error.message);
      res.status(503).render("error", {
        title: "Error",
        message: "Unable to connect to the database. Please try again later.",
        status: 503,
      });
    } else {
      console.error("View post error:", error.message);
      res.status(500).render("error", {
        title: "Error",
        message: "An error occurred while loading the video. Please try again.",
        status: 500,
      });
    }
  }
});

// POST add comment to post
router.post("/:id/comments", async function (req, res, next) {
  try {
    if (!req.user) {
      throw new PostError("You must be logged in to comment", "/users/login", 401);
    }

    const postId = req.params.id;
    const { comment_text } = req.body;

    // Validate post ID
    if (!validator.isInt(postId, { min: 1 })) {
      throw new PostError("Invalid video ID", "/posts", 400);
    }

    if (!comment_text || comment_text.trim() === "") {
      throw new PostError("Comment cannot be empty", `/posts/${postId}`, 400);
    }

    // Sanitize and validate comment
    const sanitizedComment = validator.trim(comment_text);

    if (!validator.isLength(sanitizedComment, { min: 1, max: 5000 })) {
      throw new PostError("Comment must be between 1 and 5000 characters", `/posts/${postId}`, 400);
    }

    // Verify post exists
    const [posts] = await db.query("SELECT id FROM Posts WHERE id = ?", [postId]);
    if (posts.length === 0) {
      throw new PostError("Video not found", "/posts", 404);
    }

    await db.query(
      "INSERT INTO Comments (user_id, post_id, comment_text) VALUES (?, ?, ?)",
      [req.user.id, postId, sanitizedComment]
    );

    res.redirect(`/posts/${postId}`);
  } catch (error) {
    if (error instanceof PostError) {
      const status = error.getStatus();
      res.status(status).render("error", {
        title: "Error",
        message: error.getMessage(),
        status,
      });
    } else if (error.code === "ECONNREFUSED" || error.code === "ER_ACCESS_DENIED_ERROR" || error.code === "ENOTFOUND") {
      console.error("Database connection error:", error.message);
      res.status(503).render("error", {
        title: "Error",
        message: "Unable to connect to the database. Please try again later.",
        status: 503,
      });
    } else {
      console.error("Comment error:", error.message);
      res.status(500).render("error", {
        title: "Error",
        message: "An error occurred while posting your comment. Please try again.",
        status: 500,
      });
    }
  }
});

module.exports = router;

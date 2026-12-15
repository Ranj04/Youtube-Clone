# YouTube Clone

A full-stack video sharing web application built with Node.js and Express.

## Features

- **User Authentication** - Register, login, and session management
- **Video Posts** - Share videos with titles and descriptions
- **Comments** - Engage with content through comments
- **Responsive Design** - Works on desktop and mobile devices

## Tech Stack

**Backend**
- Node.js
- Express.js
- MySQL
- Handlebars (templating)

**Frontend**
- HTML5 / CSS3
- Server-rendered Handlebars views (the Express app ships no client-side JavaScript)
- Responsive grid layouts

## Getting Started

### Prerequisites
- Node.js (v26+)
- MySQL (v8.0+)

### Installation

```bash
# Clone the repository
git clone https://github.com/Ranj04/Youtube-Clone.git
cd Youtube-Clone/application

# Install dependencies
npm install

# Configure the database connection (see below)
cp .env.example .env

# Set up the database
npm run builddb

# Start the server
npm start
```

The app runs at `http://localhost:3000`

### Database Configuration

The server and `npm run builddb` load `application/.env` automatically (via dotenv). Edit it with your MySQL credentials:
```
MYSQLHOST=localhost
MYSQLUSER=root
MYSQLPASSWORD=your_password
MYSQLDATABASE=youtube_clone
MYSQLPORT=3306
```

`SESSION_SECRET` signs the login cookie. It can stay empty for local development (a random secret is used and sessions reset on restart). In production (`NODE_ENV=production` or on Railway) the app refuses to start unless it is set to at least 32 characters, e.g. the output of `openssl rand -hex 32`.

### Tests

```bash
cd application
npm test
```

The tests use `node:test` and `supertest` with a mocked database, so they don't need MySQL.

## Project Structure

```
├── application/
│   ├── app.js              # Express app configuration
│   ├── bin/
│   │   ├── www             # Server entry point
│   │   └── dbloader        # Database initialization
│   ├── routes/
│   │   ├── index.js        # Home routes
│   │   ├── users.js        # Auth routes
│   │   └── posts.js        # Video & comment routes
│   ├── views/              # Handlebars templates
│   ├── middleware/         # Session/auth middleware
│   ├── helpers/            # Database, session & error utilities
│   └── public/             # Static assets served at /public
└── *.html, styles.css, validation.js, fetchPhotos.js
                            # Earlier static course-assignment pages
                            # (not served by the Express app)
```

## Deploy to Railway

### Manual Deployment

1. **Create a Railway Account**
   - Go to [railway.app](https://railway.app) and sign up

2. **Create New Project**
   - Click "New Project" → "Deploy from GitHub repo"
   - Connect your GitHub account and select this repository

3. **Add MySQL Database**
   - In your project, click "New" → "Database" → "Add MySQL"
   - Railway automatically sets up the database and environment variables

4. **Configure Environment Variables**
   Railway auto-configures the MySQL variables. Add a session secret (the app refuses to start in production without one):
   ```
   SESSION_SECRET=<output of: openssl rand -hex 32>
   ```

5. **Deploy**
   - Railway will automatically build and deploy your app
   - The database tables are created automatically on first start

6. **Get Your URL**
   - Go to Settings → Domains → Generate Domain
   - Your app is now live!

### Environment Variables (Auto-configured by Railway)

| Variable | Description |
|----------|-------------|
| `MYSQLHOST` | MySQL host address |
| `MYSQLUSER` | MySQL username |
| `MYSQLPASSWORD` | MySQL password |
| `MYSQLDATABASE` | Database name |
| `MYSQLPORT` | MySQL port |
| `PORT` | Web server port |
| `SESSION_SECRET` | Signs the login session cookie; set it yourself (not auto-configured) |

## Screenshots

The application features a clean, modern UI with:
- Gradient headers and navigation
- Card-based video grid layout
- Smooth hover animations
- Mobile-responsive design

## License

MIT

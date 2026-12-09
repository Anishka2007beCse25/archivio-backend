
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import db from './db.js';
import { getPopularMovies } from './tmdb.js';
import { getPopularBooks } from './openlibrary.js';
import { getPopularMusic } from './itunes.js';

const app = express();

app.use(express.json());
app.use(cors());

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
    throw new Error('JWT_SECRET is missing from environment variables.');
}

// Verify login token
function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
        ? authHeader.split(' ')[1]
        : null;

    if (!token) {
        return res.status(401).json({
            message: 'Authentication required. Please log in.'
        });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.user = { id: decoded.id };
        next();
    } catch {
        return res.status(403).json({
            message: 'Invalid or expired login token.'
        });
    }
}

// Check MySQL connection
db.getConnection()
    .then((connection) => {
        console.log('MySQL connected successfully!');
        connection.release();
    })
    .catch((error) => {
        console.log('MySQL connection failed:', error.message);
    });

// Backend home route
app.get('/', (req, res) => {
    res.send('Archivio Backend is running!');
});

// Register
app.post('/api/auth/register', async (req, res) => {
    try {
        const {
            firstName,
            lastName,
            username,
            email,
            phone,
            password
        } = req.body;

        if (!firstName || !lastName || !username || !email || !phone || !password) {
            return res.status(400).json({
                message: 'Please fill in all fields.'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const name = `${firstName} ${lastName}`;

        const [result] = await db.query(
            `INSERT INTO users (name, username, email, phone, password)
             VALUES (?, ?, ?, ?, ?)`,
            [name, username, email, phone, hashedPassword]
        );

        res.status(201).json({
            message: 'Account created successfully!',
            user: {
                id: result.insertId,
                firstName,
                lastName,
                username,
                email,
                phone
            }
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                message: 'Username, email, or phone number already exists.'
            });
        }

        console.error('Registration error:', error);
        res.status(500).json({
            message: 'Registration failed. Please try again.'
        });
    }
});

// Login
app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: 'Please enter your email and password.'
            });
        }

        const [rows] = await db.query(
            'SELECT * FROM users WHERE email = ?',
            [email.trim().toLowerCase()]
        );

        if (rows.length === 0) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        const savedUser = rows[0];

        const passwordMatches = await bcrypt.compare(
            password,
            savedUser.password
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        const nameParts = savedUser.name.split(' ');

        const user = {
            id: savedUser.id,
            firstName: nameParts[0],
            lastName: nameParts.slice(1).join(' '),
            username: savedUser.username,
            email: savedUser.email,
            phone: savedUser.phone
        };

        const token = jwt.sign(
            { id: savedUser.id },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        res.json({
            message: 'Login successful!',
            user,
            token
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({
            message: 'Login failed. Please try again.'
        });
    }
});

// Add media to authenticated user's archive
app.post('/api/archive', authenticateToken, async (req, res) => {
    try {
        const {
            apiId,
            apiSource,
            title,
            mediaType,
            releaseYear,
            posterUrl,
            description
        } = req.body;

        if (!apiId || !apiSource || !title || !mediaType) {
            return res.status(400).json({
                message: 'Missing required media information.'
            });
        }

        const [existingMedia] = await db.query(
            'SELECT id FROM media WHERE api_id = ? AND api_source = ?',
            [String(apiId), apiSource]
        );

        let mediaId;

        if (existingMedia.length > 0) {
            mediaId = existingMedia[0].id;
        } else {
            const [mediaResult] = await db.query(
                `INSERT INTO media
                (api_id, api_source, title, media_type, release_year, poster_url, description)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    String(apiId),
                    apiSource,
                    title,
                    mediaType,
                    releaseYear ? String(releaseYear) : null,
                    posterUrl || null,
                    description || null
                ]
            );

            mediaId = mediaResult.insertId;
        }

        await db.query(
            'INSERT INTO user_archive (user_id, media_id) VALUES (?, ?)',
            [req.user.id, mediaId]
        );

        res.status(201).json({
            message: 'Media added to archive successfully!'
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                message: 'This item is already in your archive.'
            });
        }

        console.error('Archive error:', error);
        res.status(500).json({
            message: 'Unable to add item to archive.'
        });
    }
});

// Get authenticated user's archive
app.get('/api/archive', authenticateToken, async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT
                m.id,
                m.title,
                m.media_type AS category,
                m.release_year AS year,
                m.poster_url AS image,
                m.description
            FROM user_archive ua
            JOIN media m ON ua.media_id = m.id
            WHERE ua.user_id = ?
            ORDER BY ua.archived_at DESC`,
            [req.user.id]
        );

        res.json(rows);
    } catch (error) {
        console.error('Fetch archive error:', error);
        res.status(500).json({
            message: 'Unable to fetch archive.'
        });
    }
});

// Remove media from authenticated user's archive
app.delete('/api/archive/:mediaId', authenticateToken, async (req, res) => {
    try {
        const { mediaId } = req.params;

        const [result] = await db.query(
            'DELETE FROM user_archive WHERE user_id = ? AND media_id = ?',
            [req.user.id, mediaId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Item not found in archive.'
            });
        }

        res.json({
            message: 'Item removed from archive successfully!'
        });
    } catch (error) {
        console.error('Remove archive error:', error);
        res.status(500).json({
            message: 'Unable to remove item from archive.'
        });
    }
});

// Add a review
app.post('/api/reviews', authenticateToken, async (req, res) => {
    try {
        const { mediaId, rating, reviewText } = req.body;

        if (!mediaId || !rating || !reviewText?.trim()) {
            return res.status(400).json({
                message: 'Please provide all review details.'
            });
        }

        if (!Number.isInteger(Number(rating)) || rating < 1 || rating > 5) {
            return res.status(400).json({
                message: 'Rating must be between 1 and 5.'
            });
        }

        const [result] = await db.query(
            `INSERT INTO reviews (user_id, media_id, rating, review_text)
             VALUES (?, ?, ?, ?)`,
            [req.user.id, mediaId, rating, reviewText.trim()]
        );

        res.status(201).json({
            message: 'Review submitted successfully!',
            reviewId: result.insertId
        });
    } catch (error) {
        console.error('Add review error:', error);
        res.status(500).json({
            message: 'Unable to submit review.'
        });
    }
});

// Get all reviews (public)
app.get('/api/reviews', async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT
                r.id,
                r.rating,
                r.user_id,
                r.review_text,
                r.created_at,
                u.username,
                m.title,
                m.media_type AS category,
                m.poster_url AS image
            FROM reviews r
            JOIN users u ON r.user_id = u.id
            JOIN media m ON r.media_id = m.id
            ORDER BY r.created_at DESC`
        );

        res.json(rows);
    } catch (error) {
        console.error('Fetch reviews error:', error);
        res.status(500).json({
            message: 'Unable to fetch reviews.'
        });
    }
});

// Delete authenticated user's own review
app.delete('/api/reviews/:reviewId', authenticateToken, async (req, res) => {
    try {
        const { reviewId } = req.params;

        const [result] = await db.query(
            'DELETE FROM reviews WHERE id = ? AND user_id = ?',
            [reviewId, req.user.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Review not found or you cannot delete this review.'
            });
        }

        res.json({
            message: 'Review deleted successfully!'
        });
    } catch (error) {
        console.error('Delete review error:', error);
        res.status(500).json({
            message: 'Unable to delete review.'
        });
    }
});

// Public catalogue routes
app.get('/api/movies/popular', async (req, res) => {
    try {
        res.json(await getPopularMovies());
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/books', async (req, res) => {
    try {
        res.json(await getPopularBooks());
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/music', async (req, res) => {
    try {
        res.json(await getPopularMusic());
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Start server
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});

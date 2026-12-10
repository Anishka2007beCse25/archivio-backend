
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcrypt';
import db from './db.js';
import { getPopularMovies } from './tmdb.js';
import { getPopularBooks } from './openlibrary.js';
import { getPopularMusic } from './itunes.js';

const app = express();

// Middleware
app.use(express.json());
app.use(cors());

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

// Test database route
app.get('/test-db', async (req, res) => {
    try {
        const [rows] = await db.query('SHOW TABLES');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Register a new user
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
            [name, username, email.trim().toLowerCase(), phone, hashedPassword]
        );

        res.status(201).json({
            message: 'Account created successfully!',
            user: {
                id: result.insertId,
                firstName,
                lastName,
                username,
                email: email.trim().toLowerCase(),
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

// Login an existing user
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

        res.json({
            message: 'Login successful!',
            user: {
                id: savedUser.id,
                firstName: nameParts[0],
                lastName: nameParts.slice(1).join(' '),
                username: savedUser.username,
                email: savedUser.email,
                phone: savedUser.phone
            }
        });

    } catch (error) {
        console.error('Login error:', error);

        res.status(500).json({
            message: 'Login failed. Please try again.'
        });
    }
});


// ============================================
// USER FOLLOW SYSTEM
// ============================================

// Get all registered users except the current user
app.get('/api/users', async (req, res) => {
    try {
        const currentUserId = Number(req.query.currentUserId);

        if (!Number.isInteger(currentUserId) || currentUserId <= 0) {
            return res.status(400).json({
                message: 'A valid current user ID is required.'
            });
        }

        const [users] = await db.query(
            `SELECT
                u.id,
                u.name,
                u.username,
                COALESCE(up.bio, '') AS bio,
                up.profile_image AS profileImage,

                (SELECT COUNT(*)
                 FROM user_follows
                 WHERE following_id = u.id) AS followersCount,

                (SELECT COUNT(*)
                 FROM user_follows
                 WHERE follower_id = u.id) AS followingCount,

                EXISTS (
                    SELECT 1
                    FROM user_follows
                    WHERE follower_id = ?
                    AND following_id = u.id
                ) AS isFollowing

            FROM users u
            LEFT JOIN user_profiles up ON up.user_id = u.id
            WHERE u.id != ?
            ORDER BY u.created_at DESC`,
            [currentUserId, currentUserId]
        );

        res.json(users);

    } catch (error) {
        console.error('Fetch users error:', error);

        res.status(500).json({
            message: 'Unable to fetch users.'
        });
    }
});


// Follow another user
app.post('/api/follow/:followingId', async (req, res) => {
    try {
        const followerId = Number(req.body.followerId);
        const followingId = Number(req.params.followingId);

        if (
            !Number.isInteger(followerId) || followerId <= 0 ||
            !Number.isInteger(followingId) || followingId <= 0
        ) {
            return res.status(400).json({
                message: 'Invalid user IDs.'
            });
        }

        if (followerId === followingId) {
            return res.status(400).json({
                message: 'You cannot follow yourself.'
            });
        }

        const [users] = await db.query(
            'SELECT id FROM users WHERE id IN (?, ?)',
            [followerId, followingId]
        );

        if (users.length !== 2) {
            return res.status(404).json({
                message: 'User not found.'
            });
        }

        const [existingFollow] = await db.query(
            `SELECT id FROM user_follows
             WHERE follower_id = ? AND following_id = ?`,
            [followerId, followingId]
        );

        if (existingFollow.length > 0) {
            return res.status(409).json({
                message: 'You are already following this user.'
            });
        }

        await db.query(
            `INSERT INTO user_follows (follower_id, following_id)
             VALUES (?, ?)`,
            [followerId, followingId]
        );

        res.status(201).json({
            message: 'User followed successfully!'
        });

    } catch (error) {
        console.error('Follow error:', error);

        res.status(500).json({
            message: 'Unable to follow user.'
        });
    }
});


// Unfollow a user
app.delete('/api/follow/:followerId/:followingId', async (req, res) => {
    try {
        const followerId = Number(req.params.followerId);
        const followingId = Number(req.params.followingId);

        if (
            !Number.isInteger(followerId) || followerId <= 0 ||
            !Number.isInteger(followingId) || followingId <= 0
        ) {
            return res.status(400).json({
                message: 'Invalid user IDs.'
            });
        }

        const [result] = await db.query(
            `DELETE FROM user_follows
             WHERE follower_id = ? AND following_id = ?`,
            [followerId, followingId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Follow relationship not found.'
            });
        }

        res.json({
            message: 'User unfollowed successfully!'
        });

    } catch (error) {
        console.error('Unfollow error:', error);

        res.status(500).json({
            message: 'Unable to unfollow user.'
        });
    }
});


// Get follower and following counts
app.get('/api/users/:userId/follow-stats', async (req, res) => {
    try {
        const userId = Number(req.params.userId);

        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(400).json({
                message: 'Invalid user ID.'
            });
        }

        const [users] = await db.query(
            'SELECT id FROM users WHERE id = ?',
            [userId]
        );

        if (users.length === 0) {
            return res.status(404).json({
                message: 'User not found.'
            });
        }

        const [stats] = await db.query(
            `SELECT
                (SELECT COUNT(*)
                 FROM user_follows
                 WHERE following_id = ?) AS followersCount,

                (SELECT COUNT(*)
                 FROM user_follows
                 WHERE follower_id = ?) AS followingCount`,
            [userId, userId]
        );

        res.json(stats[0]);

    } catch (error) {
        console.error('Follow stats error:', error);

        res.status(500).json({
            message: 'Unable to fetch follow statistics.'
        });
    }
});


// ============================================
// ARCHIVE APIs
// ============================================

// Add media to a user's archive
app.post('/api/archive', async (req, res) => {
    try {
        const {
            userId,
            apiId,
            apiSource,
            title,
            mediaType,
            releaseYear,
            posterUrl,
            description
        } = req.body;

        if (!userId || !apiId || !apiSource || !title || !mediaType) {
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
            [userId, mediaId]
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

// Get a user's archived media
app.get('/api/archive/:userId', async (req, res) => {
    try {
        const { userId } = req.params;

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
            [userId]
        );

        res.json(rows);

    } catch (error) {
        console.error('Fetch archive error:', error);

        res.status(500).json({
            message: 'Unable to fetch archive.'
        });
    }
});

// Remove media from a user's archive
app.delete('/api/archive/:userId/:mediaId', async (req, res) => {
    try {
        const { userId, mediaId } = req.params;

        const [result] = await db.query(
            'DELETE FROM user_archive WHERE user_id = ? AND media_id = ?',
            [userId, mediaId]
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


// ============================================
// REVIEW APIs
// ============================================

// Add a new review
app.post('/api/reviews', async (req, res) => {
    try {
        const { userId, mediaId, rating, reviewText } = req.body;

        if (!userId || !mediaId || !rating || !reviewText?.trim()) {
            return res.status(400).json({
                message: 'Please provide all review details.'
            });
        }

        if (rating < 1 || rating > 5) {
            return res.status(400).json({
                message: 'Rating must be between 1 and 5.'
            });
        }

        const [result] = await db.query(
            `INSERT INTO reviews (user_id, media_id, rating, review_text)
             VALUES (?, ?, ?, ?)`,
            [userId, mediaId, rating, reviewText.trim()]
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

// Get all submitted reviews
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

// Delete a user's own review
app.delete('/api/reviews/:reviewId/:userId', async (req, res) => {
    try {
        const { reviewId, userId } = req.params;

        const [result] = await db.query(
            'DELETE FROM reviews WHERE id = ? AND user_id = ?',
            [reviewId, userId]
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


// ============================================
// EXTERNAL MEDIA APIs
// ============================================

// Get popular movies from TMDB
app.get('/api/movies/popular', async (req, res) => {
    try {
        const movies = await getPopularMovies();
        res.json(movies);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get popular books from Open Library
app.get('/api/books', async (req, res) => {
    try {
        const books = await getPopularBooks();
        res.json(books);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get popular music from iTunes
app.get('/api/music', async (req, res) => {
    try {
        const music = await getPopularMusic();
        res.json(music);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});


// Start server - Render compatible
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});

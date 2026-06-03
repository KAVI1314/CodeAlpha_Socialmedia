const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/uploads', express.static('uploads'));

// Create uploads folder if not exists
if (!fs.existsSync('./uploads')) {
    fs.mkdirSync('./uploads');
}

// MongoDB Connection
mongoose.connect('mongodb://127.0.0.1:27017/socialmedia', {
    useNewUrlParser: true,
    useUnifiedTopology: true
}).then(() => console.log('✅ MongoDB connected successfully'))
    .catch(err => console.log('❌ MongoDB error:', err));

// File upload configuration
const storage = multer.diskStorage({
    destination: './uploads/',
    filename: (req, file, cb) => {
        cb(null, Date.now() + path.extname(file.originalname));
    }
});
const upload = multer({ storage });

// ========== SCHEMAS ==========
const UserSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    profilePic: { type: String, default: '' },
    bio: { type: String, default: '' },
    followers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    following: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    createdAt: { type: Date, default: Date.now }
});

const PostSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    content: { type: String, required: true },
    image: { type: String, default: '' },
    likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    comments: [{
        userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        username: String,
        text: String,
        createdAt: { type: Date, default: Date.now }
    }],
    createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', UserSchema);
const Post = mongoose.model('Post', PostSchema);

// ========== MIDDLEWARE ==========
const authenticate = (req, res, next) => {
    const authHeader = req.header('Authorization');
    if (!authHeader) {
        return res.status(401).json({ error: 'Access denied. No token provided.' });
    }

    try {
        const token = authHeader.replace('Bearer ', '');
        const decoded = jwt.verify(token, 'socialmedia_secret_key_2024');
        req.userId = decoded.userId;
        next();
    } catch (error) {
        res.status(401).json({ error: 'Invalid token.' });
    }
};

// ========== AUTH ROUTES ==========
// Register
app.post('/api/register', async (req, res) => {
    try {
        const { username, email, password } = req.body;

        const existingUser = await User.findOne({ $or: [{ email }, { username }] });
        if (existingUser) {
            return res.status(400).json({ error: 'Username or email already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const user = new User({ username, email, password: hashedPassword });
        await user.save();

        res.json({ message: 'Registration successful! Please login.' });
    } catch (err) {
        res.status(500).json({ error: 'Registration failed' });
    }
});

// Login
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await User.findOne({ email });

        if (!user) {
            return res.status(400).json({ error: 'User not found' });
        }

        const valid = await bcrypt.compare(password, user.password);
        if (!valid) {
            return res.status(400).json({ error: 'Invalid password' });
        }

        const token = jwt.sign({ userId: user._id }, 'socialmedia_secret_key_2024');
        res.json({
            token,
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                profilePic: user.profilePic,
                bio: user.bio,
                followersCount: user.followers.length,
                followingCount: user.following.length
            }
        });
    } catch (err) {
        res.status(500).json({ error: 'Login failed' });
    }
});

// Get current user
app.get('/api/me', authenticate, async (req, res) => {
    try {
        const user = await User.findById(req.userId)
            .select('-password')
            .populate('followers', 'username profilePic')
            .populate('following', 'username profilePic');

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json(user);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch user' });
    }
});

// ========== USER ROUTES ==========
// Get user profile by ID
app.get('/api/users/:userId', authenticate, async (req, res) => {
    try {
        const user = await User.findById(req.params.userId)
            .select('-password')
            .populate('followers', 'username profilePic')
            .populate('following', 'username profilePic');

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        // Check if current user follows this user
        const isFollowing = user.followers.some(f => f._id.toString() === req.userId);

        res.json({
            ...user.toObject(),
            isFollowing
        });
    } catch (err) {
        res.status(500).json({ error: 'Error fetching user' });
    }
});

// Update profile
app.put('/api/users/profile', authenticate, async (req, res) => {
    try {
        const { bio, username } = req.body;
        const user = await User.findById(req.userId);

        if (bio !== undefined) user.bio = bio;
        if (username) user.username = username;

        await user.save();
        res.json({ message: 'Profile updated', user: { username: user.username, bio: user.bio } });
    } catch (err) {
        res.status(500).json({ error: 'Update failed' });
    }
});

// Upload profile picture
app.post('/api/users/profile-pic', authenticate, upload.single('profilePic'), async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (req.file) {
            user.profilePic = `/uploads/${req.file.filename}`;
            await user.save();
        }
        res.json({ profilePic: user.profilePic });
    } catch (err) {
        res.status(500).json({ error: 'Upload failed' });
    }
});

// Follow/Unfollow user
app.post('/api/users/:userId/follow', authenticate, async (req, res) => {
    try {
        const userToFollow = await User.findById(req.params.userId);
        const currentUser = await User.findById(req.userId);

        if (!userToFollow || !currentUser) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (userToFollow._id.toString() === req.userId) {
            return res.status(400).json({ error: 'Cannot follow yourself' });
        }

        const isFollowing = currentUser.following.includes(req.params.userId);

        if (isFollowing) {
            // Unfollow
            currentUser.following = currentUser.following.filter(id => id.toString() !== req.params.userId);
            userToFollow.followers = userToFollow.followers.filter(id => id.toString() !== req.userId);
            await currentUser.save();
            await userToFollow.save();
            res.json({ message: 'Unfollowed', following: false });
        } else {
            // Follow
            currentUser.following.push(req.params.userId);
            userToFollow.followers.push(req.userId);
            await currentUser.save();
            await userToFollow.save();
            res.json({ message: 'Followed', following: true });
        }
    } catch (err) {
        res.status(500).json({ error: 'Action failed' });
    }
});

// ========== POST ROUTES ==========
// Create post
app.post('/api/posts', authenticate, upload.single('image'), async (req, res) => {
    try {
        const { content } = req.body;
        const post = new Post({
            userId: req.userId,
            content: content,
            image: req.file ? `/uploads/${req.file.filename}` : ''
        });

        await post.save();
        await post.populate('userId', 'username profilePic');

        res.json(post);
    } catch (err) {
        res.status(500).json({ error: 'Failed to create post' });
    }
});

// Get all posts (feed)
app.get('/api/posts', authenticate, async (req, res) => {
    try {
        const posts = await Post.find()
            .populate('userId', 'username profilePic')
            .populate('comments.userId', 'username')
            .sort('-createdAt');

        const postsWithLikeStatus = posts.map(post => ({
            ...post.toObject(),
            isLiked: post.likes.includes(req.userId)
        }));

        res.json(postsWithLikeStatus);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch posts' });
    }
});

// Get user's posts
app.get('/api/users/:userId/posts', authenticate, async (req, res) => {
    try {
        const posts = await Post.find({ userId: req.params.userId })
            .populate('userId', 'username profilePic')
            .sort('-createdAt');
        res.json(posts);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch posts' });
    }
});

// Like/Unlike post
app.post('/api/posts/:postId/like', authenticate, async (req, res) => {
    try {
        const post = await Post.findById(req.params.postId);
        if (!post) {
            return res.status(404).json({ error: 'Post not found' });
        }

        const likeIndex = post.likes.indexOf(req.userId);

        if (likeIndex === -1) {
            post.likes.push(req.userId);
            await post.save();
            res.json({ liked: true, likesCount: post.likes.length });
        } else {
            post.likes.splice(likeIndex, 1);
            await post.save();
            res.json({ liked: false, likesCount: post.likes.length });
        }
    } catch (err) {
        res.status(500).json({ error: 'Action failed' });
    }
});

// Add comment
app.post('/api/posts/:postId/comment', authenticate, async (req, res) => {
    try {
        const { text } = req.body;
        const user = await User.findById(req.userId);
        const post = await Post.findById(req.params.postId);

        if (!post) {
            return res.status(404).json({ error: 'Post not found' });
        }

        post.comments.push({
            userId: req.userId,
            username: user.username,
            text: text
        });

        await post.save();
        res.json(post.comments);
    } catch (err) {
        res.status(500).json({ error: 'Failed to add comment' });
    }
});

// Delete post
app.delete('/api/posts/:postId', authenticate, async (req, res) => {
    try {
        const post = await Post.findById(req.params.postId);

        if (!post) {
            return res.status(404).json({ error: 'Post not found' });
        }

        if (post.userId.toString() !== req.userId) {
            return res.status(403).json({ error: 'Not authorized' });
        }

        await post.deleteOne();
        res.json({ message: 'Post deleted' });
    } catch (err) {
        res.status(500).json({ error: 'Deletion failed' });
    }
});

// ========== SEARCH ROUTES ==========
app.get('/api/search/users', authenticate, async (req, res) => {
    try {
        const { q } = req.query;
        const users = await User.find({
            username: { $regex: q, $options: 'i' }
        }).select('username profilePic bio').limit(10);

        res.json(users);
    } catch (err) {
        res.status(500).json({ error: 'Search failed' });
    }
});

// ========== START SERVER ==========
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
    console.log(`\n🚀 =========================================`);
    console.log(`   SOCIAL MEDIA PLATFORM - SERVER RUNNING`);
    console.log(`   =========================================`);
    console.log(`   📡 Server: http://localhost:${PORT}`);
    console.log(`   ✅ Ready to accept connections`);
    console.log(`=========================================\n`);
});
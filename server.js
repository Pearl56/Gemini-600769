const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

// ถังเก็บข้อมูลจำลอง (In-Memory Database)
const usersDatabase = []; 
const onlineUsers = {}; // เก็บความเชื่อมโยง email -> socket.id
const chatHistory = []; 

// ตั้งค่าที่เก็บรูปภาพ (สร้างโฟลเดอร์ uploads อัตโนมัติถ้ายังไม่มี)
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => { cb(null, uploadDir); },
    filename: (req, file, cb) => {
        cb(null, `cam-${Date.now()}${path.extname(file.originalname)}`);
    }
});
const upload = multer({ storage: storage });

// 🟢 1. สมัครสมาชิกใหม่
app.post('/api/signup-auth', (req, res) => {
    const { email, firstname, lastname, phone, student_id, grade, room_no, password } = req.body;
    
    if (!email || !password) return res.status(400).json({ error: "ข้อมูลไม่ครบถ้วน" });

    const normEmail = email.toLowerCase().trim();
    let existingUser = usersDatabase.find(u => u.email.toLowerCase().trim() === normEmail);
    if (existingUser) return res.status(400).json({ error: "อีเมลนี้เคยลงทะเบียนในระบบแล้ว" });

    const ipAddress = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
    
    const newUser = { 
        email: normEmail, firstname, lastname, phone, student_id, grade, room_no, password,
        lastLoginAt: new Date(), ipAddress, status: "offline" 
    };
    usersDatabase.push(newUser);
    
    console.log(`✨ [สมัครใหม่สำเร็จ]: บัญชี ${normEmail}`);
    res.status(200).json({ message: "ลงทะเบียนสำเร็จ" });
});

// 🟢 2. เข้าสู่ระบบ
app.post('/api/login-auth', (req, res) => {
    const { identifier, password } = req.body;
    const normIdentifier = identifier.toLowerCase().trim();

    let user = usersDatabase.find(u => u.email.toLowerCase().trim() === normIdentifier || u.phone === identifier);
    if (!user) return res.status(400).json({ error: "ไม่พบข้อมูลบัญชีผู้ใช้งานนี้ในระบบ" });
    if (user.password !== password) return res.status(400).json({ error: "รหัสผ่านไม่ถูกต้อง" });

    user.lastLoginAt = new Date();
    user.ipAddress = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';

    console.log(`🔓 [เข้าสู่ระบบสำเร็จ]: บัญชี ${user.email}`);
    res.status(200).json({ message: "ล็อกอินผ่านสำเร็จ", user });
});

// 🟢 3. ดึงรายชื่อผู้ใช้ทั้งหมด
app.get('/api/users', (req, res) => {
    const updatedUsers = usersDatabase.map(user => ({
        ...user,
        status: onlineUsers[user.email.toLowerCase().trim()] ? "online" : "offline"
    }));
    res.status(200).json(updatedUsers);
});

// 🟢 4. ดึงประวัติการคุยแชทย้อนหลังระหว่างสองคู่สนทนา
app.get('/api/chats/:email', (req, res) => {
    const targetEmail = req.params.email.toLowerCase().trim();
    const adminEmail = "admin@system.com";

    const history = chatHistory.filter(c => 
        (c.sender.toLowerCase().trim() === targetEmail && c.receiver.toLowerCase().trim() === adminEmail) ||
        (c.sender.toLowerCase().trim() === adminEmail && c.receiver.toLowerCase().trim() === targetEmail)
    );
    res.status(200).json(history);
});

// 🟢 5. API อัปโหลดรูปภาพความปลอดภัย
app.post('/api/upload-image', upload.single('image'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: "ไม่พบไฟล์รูปภาพ" });
    }
    console.log(`📸 [ภาพแนบใหม่]: บันทึกไฟล์สำเร็จ -> ${req.file.filename}`);
    io.emit('new_image_arrival', { filename: req.file.filename, url: `/uploads/${req.file.filename}` });
    res.status(200).json({ message: "เซิร์ฟเวอร์ได้รับรูปภาพเรียบร้อยแล้ว", filename: req.file.filename });
});

app.use('/uploads', express.static(uploadDir));

io.on('connection', (socket) => {
    console.log('🔗 เชื่อมต่อ Socket ID:', socket.id);

    // ลงทะเบียนสิทธิ์และจัดเก็บห้องรับแชทของผู้ใช้ (รองรับ Case-Insensitive)
    socket.on('register_user', (email) => {
        if (!email) return;
        const normEmail = email.toLowerCase().trim();
        onlineUsers[normEmail] = socket.id;
        console.log(`📡 [ลงทะเบียนระบบแชท]: บัญชี ${normEmail} ผูกกับช่อง ${socket.id}`);
        io.emit('system_update_users', {});
    });

    // รับส่งแชทแบบ Real-Time และบันทึกลงประวัติเพื่อเรียกดูย้อนหลังได้ตลอดเวลา
    socket.on('send_private_message', (data) => {
        const { sender, receiver, message } = data;
        if (!sender || !receiver || !message) return;

        const normSender = sender.toLowerCase().trim();
        const normReceiver = receiver.toLowerCase().trim();

        const messagePayload = { 
            sender: normSender, 
            receiver: normReceiver, 
            message: message, 
            timestamp: new Date() 
        };
        
        chatHistory.push(messagePayload);
        
        // ค้นหาปลายทางเพื่อส่งข้อความแบบตรงจุด (Direct Message)
        const receiverSocketId = onlineUsers[normReceiver];
        if (receiverSocketId) {
            io.to(receiverSocketId).emit('receive_private_message', messagePayload);
            console.log(`✉️ [รับส่งแชท]: จาก ${normSender} ไปยัง ${normReceiver} สำเร็จ`);
        } else {
            console.log(`⚠️ [รับส่งแชท]: ข้อความจาก ${normSender} ส่งไม่สำเร็จ เนื่องจากผู้รับ ${normReceiver} ออฟไลน์`);
        }
    });

    socket.on('disconnect', () => {
        for (let email in onlineUsers) {
            if (onlineUsers[email] === socket.id) {
                console.log(`🔌 [ตัดการเชื่อมต่อแชท]: บัญชี ${email}`);
                delete onlineUsers[email];
                io.emit('system_update_users', {});
                break;
            }
        }
    });
});

server.listen(3000, () => {
    console.log('🚀 เซิร์ฟเวอร์ระบบล็อกอินและโต้ตอบแชทเรียลไทม์ รันแล้วที่พอร์ต 3000');
});
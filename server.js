const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

// ฐานข้อมูลผู้ใช้เริ่มต้น
const usersDatabase = [
    { email: "kritsada@school.com", firstname: "กฤษฎา", lastname: "แสงทอง", phone: "0812345678", student_id: "65001", grade: "ม.5", room_no: "ห้อง 1", password: "password123", lastLoginAt: "10 พ.ค. 2569", ipAddress: "192.168.1.52", status: "offline" },
    { email: "jiraphat@school.com", firstname: "จิราภัทร", lastname: "พรมรักษา", phone: "0898765432", student_id: "65002", grade: "ม.5", room_no: "ห้อง 2", password: "password123", lastLoginAt: "10 พ.ค. 2569", ipAddress: "192.168.1.104", status: "offline" },
    { email: "thanawat@school.com", firstname: "ธนวัฒน์", lastname: "ศรีสุข", phone: "0865551212", student_id: "65003", grade: "ม.6", room_no: "ห้อง 4", password: "password123", lastLoginAt: "11 พ.ค. 2569", ipAddress: "192.168.1.25", status: "offline" },
    { email: "kanokporn@school.com", firstname: "กนกพร", lastname: "ใจงาม", phone: "0991112222", student_id: "65011", grade: "ม.6", room_no: "ห้อง 3", password: "password123", lastLoginAt: "06 ก.ค. 2569", ipAddress: "192.168.1.88", status: "offline" }
]; 

const onlineUsers = {}; 
const chatHistory = []; 
const pendingLostReports = []; // คิวแจ้งของหายรอดำเนินการ

// สมัครสมาชิก
app.post('/api/signup-auth', (req, res) => {
    const { email, firstname, lastname, phone, student_id, grade, room_no, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: "ข้อมูลผู้ใช้จำเป็นไม่ครบถ้วน" });

    const cleanEmail = email.toLowerCase().trim();
    let existingUser = usersDatabase.find(u => u.email.toLowerCase().trim() === cleanEmail);
    if (existingUser) return res.status(400).json({ error: "อีเมลนี้เคยลงทะเบียนในระบบแล้ว" });

    const ipAddress = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
    const newUser = { 
        email: cleanEmail, firstname, lastname, phone, student_id, grade, room_no, password,
        lastLoginAt: new Date().toLocaleDateString('th-TH'), ipAddress, status: "offline" 
    };
    usersDatabase.push(newUser);
    res.status(200).json({ message: "ลงทะเบียนสมาชิกสำเร็จ" });
});

// เข้าสู่ระบบ
app.post('/api/login-auth', (req, res) => {
    const { identifier, password } = req.body;
    const cleanId = identifier.toLowerCase().trim();

    if (cleanId === 'admin@system.com' && password === 'admin123') {
        return res.status(200).json({ message: "ผู้ดูแลระบบเข้าใช้งานสำเร็จ", user: { email: 'admin@system.com', role: 'admin' } });
    }

    let user = usersDatabase.find(u => u.email.toLowerCase().trim() === cleanId || u.phone === cleanId);
    if (!user) return res.status(400).json({ error: "ไม่พบข้อมูลบัญชีผู้ใช้งานนี้ในระบบ" });
    if (user.password !== password) return res.status(400).json({ error: "รหัสผ่านไม่ถูกต้อง กรุณากรอกใหม่อีกครั้ง" });

    if (user.status === "suspended") {
        return res.status(403).json({ error: "บัญชีของคุณถูกระงับการเข้าใช้งานเนื่องจากความปลอดภัย" });
    }

    user.lastLoginAt = new Date().toLocaleDateString('th-TH');
    user.ipAddress = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
    res.status(200).json({ message: "ล็อกอินผ่านสำเร็จ", user });
});

// ดึงสมาชิกร่วม
app.get('/api/users', (req, res) => {
    const updatedUsers = usersDatabase.map(user => ({
        ...user,
        status: user.status === "suspended" ? "suspended" : (onlineUsers[user.email.toLowerCase().trim()] ? "online" : "offline")
    }));
    res.status(200).json(updatedUsers);
});

// จัดการระงับบัญชีความปลอดภัย
app.post('/api/users/suspend', (req, res) => {
    const { email, action } = req.body;
    const cleanEmail = email.toLowerCase().trim();
    const user = usersDatabase.find(u => u.email.toLowerCase().trim() === cleanEmail);

    if (!user) return res.status(404).json({ error: "ไม่พบข้อมูลสมาชิก" });

    if (action === "suspend") {
        user.status = "suspended";
        const socketId = onlineUsers[cleanEmail];
        if (socketId) {
            io.to(socketId).emit('force_logout_notification', {
                reason: "บัญชีของคุณถูกระงับชั่วคราวเนื่องจากความปลอดภัยส่วนรวม"
            });
        }
    } else {
        user.status = "offline";
    }
    res.status(200).json({ message: "อัปเดตสถานะระงับสำเร็จ" });
});

// ส่งคำร้องแจ้งทำของหาย
app.post('/api/lost-reports', (req, res) => {
    const { title, location, time, category, color, desc, imageUrl, sender } = req.body;
    const newReport = {
        id: `lost-${Date.now()}`,
        title, location, time, category, color, desc, imageUrl, sender,
        createdAt: new Date()
    };
    pendingLostReports.push(newReport);
    io.emit('new_lost_report_submitted', newReport);
    res.status(201).json({ message: "ยื่นเรื่องแจ้งของหายสำเร็จ", report: newReport });
});

app.get('/api/lost-reports', (req, res) => {
    res.status(200).json(pendingLostReports);
});

app.delete('/api/lost-reports/:id', (req, res) => {
    const { id } = req.params;
    const index = pendingLostReports.findIndex(r => r.id === id);
    if (index !== -1) {
        pendingLostReports.splice(index, 1);
        io.emit('lost_report_removed', { id });
        return res.status(200).json({ message: "ถอนรายงานสำเร็จ" });
    }
    res.status(404).json({ error: "ไม่พบบันทึกรายงาน" });
});

// ดึงประวัติแชทรายบุคคล
app.get('/api/chats/:email', (req, res) => {
    const { email } = req.params;
    const cleanEmail = email.toLowerCase().trim();
    const history = chatHistory.filter(c => 
        c.sender.toLowerCase().trim() === cleanEmail || 
        c.receiver.toLowerCase().trim() === cleanEmail
    );
    res.status(200).json(history);
});

// การจัดการเชื่อมต่อของ Socket.io
io.on('connection', (socket) => {
    socket.on('register_user', (email) => {
        if (!email) return;
        const cleanEmail = email.toLowerCase().trim();
        onlineUsers[cleanEmail] = socket.id;
        io.emit('system_update_users', {});
    });

    socket.on('send_private_message', (data) => {
        const { sender, receiver, message } = data;
        const senderClean = sender.toLowerCase().trim();
        const receiverClean = receiver.toLowerCase().trim();

        const msgPayload = { sender: senderClean, receiver: receiverClean, message, timestamp: new Date() };
        chatHistory.push(msgPayload);
        
        // ส่งหาผู้รับ (ถ้าไม่ใช่ตัวเอง)
        const rSocket = onlineUsers[receiverClean];
        if (rSocket && rSocket !== socket.id) {
            io.to(rSocket).emit('receive_private_message', msgPayload);
        }

        // ส่งหาแอดมิน เพื่อความมั่นใจว่าฝั่งหลังบ้านแชทจะเด้งโชว์ทันที
        if (senderClean !== 'admin@system.com' && receiverClean !== 'admin@system.com') {
            const aSocket = onlineUsers['admin@system.com'];
            if (aSocket && aSocket !== socket.id) {
                io.to(aSocket).emit('receive_private_message', msgPayload);
            }
        }
    });

    socket.on('item_approved_broadcast', () => {
        io.emit('item_approved_broadcast', {});
    });

    socket.on('disconnect', () => {
        for (let email in onlineUsers) {
            if (onlineUsers[email] === socket.id) {
                delete onlineUsers[email];
                io.emit('system_update_users', {});
                break;
            }
        }
    });
});

server.listen(3000, () => {
    console.log('🚀 เซิร์ฟเวอร์รวมบริการทำงานอย่างปลอดภัยบน พอร์ต 3000');
});
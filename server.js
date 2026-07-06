const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(cors());
// ขยายขนาด Limit สำหรับการอัปโหลดรูปภาพ Base64 ความละเอียดสูง
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

// ฐานข้อมูลผู้ใช้จำลอง (สำหรับทดสอบร่วมกับสิทธิ์ระงับการใช้งาน)
const usersDatabase = [
    { email: "kritsada@school.com", firstname: "กฤษฎา", lastname: "แสงทอง", phone: "081-234-5678", student_id: "65001", grade: "ม.5", room_no: "ห้อง 1", password: "password123", lastLoginAt: "10 พ.ค. 2569", ipAddress: "192.168.1.52", status: "offline" },
    { email: "jiraphat@school.com", firstname: "จิราภัทร", lastname: "พรมรักษา", phone: "089-876-5432", student_id: "65002", grade: "ม.5", room_no: "ห้อง 2", password: "password123", lastLoginAt: "10 พ.ค. 2569", ipAddress: "192.168.1.104", status: "offline" },
    { email: "thanawat@school.com", firstname: "ธนวัฒน์", lastname: "ศรีสุข", phone: "086-555-1212", student_id: "65003", grade: "ม.6", room_no: "ห้อง 4", password: "password123", lastLoginAt: "11 พ.ค. 2569", ipAddress: "192.168.1.25", status: "offline" },
    { email: "kanokporn@school.com", firstname: "กนกพร", lastname: "ใจงาม", phone: "099-111-2222", student_id: "65011", grade: "ม.6", room_no: "ห้อง 3", password: "password123", lastLoginAt: "06 ก.ค. 2569", ipAddress: "192.168.1.88", status: "offline" }
]; 

const onlineUsers = {}; 
const chatHistory = []; 

// 🟢 ถังเก็บข้อมูลคำร้องรอตรวจสอบความปลอดภัย (Pending Lost Reports) สำหรับแอดมินหน้า 2
const pendingLostReports = [
    {
        id: "lost-mock-1",
        title: "กระเป๋าเงินแบรนด์เนมสีน้ำตาล",
        location: "ใต้อาคารเรียน 3",
        time: "06 ก.ค. 2569 เวลา 14:00 น.",
        category: "กระเป๋า / สัมภาระ",
        color: "น้ำตาล",
        desc: "ทำหล่นบริเวณใต้อาคารเรียน 3 มีเอกสารบัตรประชาชน ชื่อ กนกพร เงินสด 500 บาท รบกวนช่วยคัดกรองให้ทีค่ะ",
        imageUrl: "", // ไม่มีรูปภาพเริ่มต้น
        createdAt: new Date(),
        sender: "kanokporn@school.com"
    }
];

// 🟢 เส้นทางสมัครสมาชิก (Sign Up)
app.post('/api/signup-auth', (req, res) => {
    const { email, firstname, lastname, phone, student_id, grade, room_no, password } = req.body;
    
    if (!email || !password) return res.status(400).json({ error: "ข้อมูลไม่ครบถ้วน" });

    const cleanEmail = email.toLowerCase().trim();
    let existingUser = usersDatabase.find(u => u.email.toLowerCase().trim() === cleanEmail);
    if (existingUser) return res.status(400).json({ error: "อีเมลนี้เคยลงทะเบียนในระบบแล้ว" });

    const ipAddress = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
    
    const newUser = { 
        email: cleanEmail, firstname, lastname, phone, student_id, grade, room_no, password,
        lastLoginAt: new Date().toLocaleDateString('th-TH'), ipAddress, status: "offline" 
    };
    usersDatabase.push(newUser);
    
    console.log(`✨ [สมัครใหม่สำเร็จ]: บัญชี ${cleanEmail}`);
    res.status(200).json({ message: "ลงทะเบียนสำเร็จ" });
});

// 🟢 เส้นทางเข้าสู่ระบบ (Log In)
app.post('/api/login-auth', (req, res) => {
    const { identifier, password } = req.body;
    const cleanId = identifier.toLowerCase().trim();

    let user = usersDatabase.find(u => u.email.toLowerCase().trim() === cleanId || u.phone === cleanId);
    if (!user) return res.status(400).json({ error: "ไม่พบข้อมูลบัญชีผู้ใช้งานนี้ในระบบ" });
    if (user.password !== password) return res.status(400).json({ error: "รหัสผ่านไม่ถูกต้อง กรุณากรอกใหม่อีกครั้ง" });

    // ตรวจสอบความปลอดภัย: บัญชีโดนระงับใช้งานอยู่หรือไม่
    if (user.status === "suspended") {
        return res.status(403).json({ error: "บัญชีของคุณถูกระงับการเข้าใช้งานเนื่องจากการทำผิดกฎความปลอดภัย!" });
    }

    user.lastLoginAt = new Date().toLocaleDateString('th-TH');
    user.ipAddress = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';

    console.log(`🔓 [เข้าสู่ระบบสำเร็จ]: บัญชี ${user.email}`);
    res.status(200).json({ message: "ล็อกอินผ่านสำเร็จ", user });
});

// ดึงข้อมูลรายชื่อผู้ใช้ทั้งหมด
app.get('/api/users', (req, res) => {
    const updatedUsers = usersDatabase.map(user => ({
        ...user,
        status: user.status === "suspended" ? "suspended" : (onlineUsers[user.email.toLowerCase().trim()] ? "online" : "offline")
    }));
    res.status(200).json(updatedUsers);
});

// ควบคุมการระงับและปลดระงับใช้งานบัญชีผู้ใช้
app.post('/api/users/suspend', (req, res) => {
    const { email, action } = req.body;
    const cleanEmail = email.toLowerCase().trim();
    const user = usersDatabase.find(u => u.email.toLowerCase().trim() === cleanEmail);

    if (!user) {
        return res.status(404).json({ error: "ไม่พบข้อมูลสมาชิกที่ต้องการระงับ" });
    }

    if (action === "suspend") {
        user.status = "suspended";
        console.log(`🚫 [ระงับบัญชีเรียบร้อย]: ${cleanEmail}`);
        
        // ส่งสัญญาณบอกลูกค้าฝั่งผู้ใช้ให้ตัดขาดระบบและ Logout ทันทีแบบเรียลไทม์
        const socketId = onlineUsers[cleanEmail];
        if (socketId) {
            io.to(socketId).emit('force_logout_notification', {
                reason: "บัญชีของคุณถูกระงับการเข้าใช้งานโดยผู้ดูแลระบบเนื่องจากการตรวจสอบพฤติกรรมละเมิดความปลอดภัยส่วนกลาง"
            });
        }
        return res.status(200).json({ message: "ระงับบัญชีเรียบร้อย" });
    } else {
        user.status = "offline";
        console.log(`🔓 [ปลดล็อกบัญชี]: ${cleanEmail}`);
        return res.status(200).json({ message: "ปลดบล็อกบัญชีเรียบร้อย" });
    }
});

// 🟢 เอพีไอระบบจัดการคำร้องแจ้งของหาย (Lost Reports API)
app.get('/api/lost-reports', (req, res) => {
    res.status(200).json(pendingLostReports);
});

app.post('/api/lost-reports', (req, res) => {
    const { title, location, time, category, color, desc, imageUrl, sender } = req.body;
    
    const newReport = {
        id: `lost-${Date.now()}`,
        title, location, time, category, color, desc, imageUrl, sender,
        createdAt: new Date()
    };
    
    pendingLostReports.push(newReport);
    console.log(`🚨 [คำร้องของหายใหม่]: ${title} จากผู้ใช้งาน ${sender}`);
    
    // บรอดแคสต์แจ้งเตือนแอดมินฝั่งแบคออฟฟิศทันที
    io.emit('new_lost_report_submitted', newReport);
    res.status(201).json({ message: "ยื่นคำร้องแจ้งของหายสำเร็จ", report: newReport });
});

app.delete('/api/lost-reports/:id', (req, res) => {
    const { id } = req.params;
    const index = pendingLostReports.findIndex(r => r.id === id);
    if (index !== -1) {
        pendingLostReports.splice(index, 1);
        io.emit('lost_report_removed', { id });
        return res.status(200).json({ message: "ลบคำร้องสำเร็จ" });
    }
    res.status(404).json({ error: "ไม่พบคำร้องที่ต้องการลบ" });
});

app.get('/api/chats/:email', (req, res) => {
    const { email } = req.params;
    const cleanEmail = email.toLowerCase().trim();
    const history = chatHistory.filter(c => 
        c.sender.toLowerCase().trim() === cleanEmail || 
        c.receiver.toLowerCase().trim() === cleanEmail
    );
    res.status(200).json(history);
});

io.on('connection', (socket) => {
    socket.on('register_user', (email) => {
        if (!email) return;
        const cleanEmail = email.toLowerCase().trim();
        onlineUsers[cleanEmail] = socket.id;
        console.log(`🔌 [ออนไลน์]: ${cleanEmail} เชื่อมโยง ID ${socket.id}`);
        io.emit('system_update_users', {});
    });

    socket.on('send_private_message', (data) => {
        const { sender, receiver, message } = data;
        const cleanSender = sender.toLowerCase().trim();
        const cleanReceiver = receiver.toLowerCase().trim();

        const messagePayload = { 
            sender: cleanSender, 
            receiver: cleanReceiver, 
            message, 
            timestamp: new Date() 
        };
        
        chatHistory.push(messagePayload);
        
        // ส่งข้อความหาคู่สนทนาแบบเฉพาะตัวบุคคล
        const receiverSocketId = onlineUsers[cleanReceiver];
        if (receiverSocketId) {
            io.to(receiverSocketId).emit('receive_private_message', messagePayload);
        }
    });

    socket.on('disconnect', () => {
        for (let email in onlineUsers) {
            if (onlineUsers[email] === socket.id) {
                console.log(`❌ [ออฟไลน์]: ${email}`);
                delete onlineUsers[email];
                io.emit('system_update_users', {});
                break;
            }
        }
    });
});

const multerDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(multerDir)) {
    fs.mkdirSync(multerDir);
}

server.listen(3000, () => {
    console.log('🚀 เซิร์ฟเวอร์ระบบ LogIn/SignUp แบบแยกความปลอดภัย รันที่พอร์ต 3000');
});
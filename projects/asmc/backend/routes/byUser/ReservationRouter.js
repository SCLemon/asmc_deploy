// for /reservation

// 全頁驗證機制
const express = require('express');
const router = express.Router();

const userModel = require('../../models/userModel');
const equipmentModel = require('../../models/equipmentModel');
const labModel = require('../..//models/labModel');

const {format} = require('date-fns');
const { v4: uuidv4 } = require('uuid');

const authMiddleware = require('../../middleware/auth.middleware');
const labMiddleware = require('../../middleware/lab.middleware');


// 前幾分鐘要取消
const { LimitMinute } = require('../globalConfig/reservationConfig')

// 獲取儀器列表
router.get('/api/reservation/user/getData', authMiddleware(1), labMiddleware, async (req, res) => {

    try {
        const equipments = await equipmentModel.find({ isDeleted: false, status: true, users: req.user.token })

        const output = equipments.map((equipment) =>{
            return {
                value: equipment.token,
                label: equipment.name,
            }
        })
        
        return res.send({
            type:'success',
            data: output,
            message:'儀器列表獲取成功！'
        });
        
    } catch (e) {
        console.log(e)
        return res.send({
            type:'error',
            message:'伺服器錯誤，請洽客服人員協助。'
        });
    }
});

// 獲取管理員資料
router.post('/api/reservation/user/getSuperUserInfo', authMiddleware(1), labMiddleware, async (req, res) => {

    const { targetEquipment } = req.body;

    try {

        const equipment = await equipmentModel.findOne({ token: targetEquipment, status: true, isDeleted: false, users: req.user.token });
        if(!equipment){
            return res.send({
                type:'error',
                data: {},
                message:'儀器管理員資訊不存在。'
            });
        }

        const superUser = await userModel.findOne({ token: equipment.superUser });

        let output = {}
        if(superUser) {

            const superUserLab = await labModel.findOne({ token: superUser.lab })
            
            output = {
                name: superUser.name,
                mailAddress: superUser.mailAddress,
                lab: superUserLab?.name
            }
        }

        return res.send({
            type:'success',
            data: output,
            message:'儀器管理員資訊獲取成功！'
        });
        
    } catch (e) {
        console.log(e)
        return res.send({
            type:'error',
            message:'伺服器錯誤，請洽客服人員協助。'
        });
    }
});

// 預約日期限制
const ReservationDays = {
    normal: 6,
    lab: 7
};

// 獲取預約狀態
router.post('/api/reservation/user/getSpecificReservationData', authMiddleware(1), labMiddleware, async (req, res) => {

    const { targetEquipment, date } = req.body;

    if (!targetEquipment || !Array.isArray(date) || date.length !== 2) {
        return res.send({
            type: 'error',
            data: [],
            message: '請求資料不完整。'
        });
    }

    try {

        const equipment = await equipmentModel.findOne({
            token: targetEquipment,
            status: true,
            isDeleted: false,
            users: req.user.token
        }).lean();

        if (!equipment) {
            return res.send({
                type: 'error',
                data: [],
                message: '儀器資料不存在。'
            });
        }

        // 判斷是否為同實驗室使用者
        const isLabUser = req.user.lab == equipment.asset;

        // 取得今天日期
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // 一般使用者最多查詢至 T+6
        const maxDate = new Date(today);
        maxDate.setDate(maxDate.getDate() + ReservationDays.normal);

        // 依使用者身分決定最終顯示天數
        const maxDays = isLabUser ? ReservationDays.lab : ReservationDays.normal;

        // 計算最終顯示結束日期
        const displayMaxDate = new Date(today);
        displayMaxDate.setDate(displayMaxDate.getDate() + maxDays);

        // 前端傳入日期
        const startDate = new Date(date[0]);
        const endDate = new Date(date[1]);

        if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
            return res.send({
                type: 'error',
                data: [],
                message: '日期格式錯誤。'
            });
        }

        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(0, 0, 0, 0);

        // 驗證前端傳入的日期範圍
        if (startDate < today || endDate > maxDate || startDate > endDate) {
            return res.send({
                type: 'error',
                data: [],
                message: `僅能查詢今天至未來 ${ReservationDays.normal} 天的預約資料。`
            });
        }

        // 建立實際查詢結束日期
        const queryEndDate = new Date(endDate);

        // 同 Lab 使用者額外提前開放一天
        if (isLabUser) {
            queryEndDate.setDate(queryEndDate.getDate() + 1);

            if (queryEndDate > displayMaxDate) {
                queryEndDate.setTime(displayMaxDate.getTime());
            }
        }

        // 取得預約使用者 Token
        const userTokens = [
            ...new Set(equipment.reservation.map(item => item.user).filter(Boolean))
        ];

        // 查詢使用者名稱
        const users = await userModel.find({
            token: { $in: userTokens }
        }).select('token name').lean();

        // 建立使用者對照表
        const userMap = new Map(
            users.map(user => [user.token, user.name])
        );

        // 建立預約資料對照表
        const reservationMap = {};

        equipment.reservation.forEach((item) => {

            if (!reservationMap[item.reserve_date]) {
                reservationMap[item.reserve_date] = {};
            }

            reservationMap[item.reserve_date][item.reserve_period] = {
                reserveId: item.reserveId,
                reserve_period: item.reserve_period,
                status: item.status,
                isMine: item.user == req.user.token,
                userName: userMap.get(item.user) || ''
            };

        });

        const weekList = ['日', '一', '二', '三', '四', '五', '六'];

        const output = [];
        const currentDate = new Date(startDate);

        while (currentDate <= queryEndDate) {

            const year = currentDate.getFullYear();

            const month = String(currentDate.getMonth() + 1).padStart(2, '0');

            const day = String(currentDate.getDate()).padStart(2, '0');

            const dateString = `${year}-${month}-${day}`;

            const displayMonth = currentDate.getMonth() + 1;

            const displayDay = currentDate.getDate();

            // 判斷是否為 Lab 額外提前開放的日期
            const isExtraDay = (
                isLabUser &&
                currentDate.getTime() === displayMaxDate.getTime()
            );

            const title = `${displayMonth}/${displayDay} (${isExtraDay ? '提前開放' : weekList[currentDate.getDay()]})`;

            const date_period = [];

            for (let hour = 0; hour < 24; hour++) {

                const period = `${String(hour).padStart(2, '0')}:00`;

                date_period.push(
                    reservationMap[dateString]?.[period] ||
                    {
                        reserveId: '',
                        reserve_period: period,
                        status: 0,
                        isMine: false,
                        userName: ''
                    }
                );

            }

            output.push({
                title,
                date: dateString,
                date_period
            });

            currentDate.setDate(currentDate.getDate() + 1);

        }

        return res.send({
            type: 'success',
            data: output,
            message: '儀器預約資料獲取成功！'
        });

    }
    catch (e) {

        console.log(e);

        return res.send({
            type: 'error',
            data: [],
            message: '伺服器錯誤，請洽客服人員協助。'
        });

    }

});


// 預約或取消預約
router.post('/api/reservation/user/handleReserve', authMiddleware(1), labMiddleware, async (req, res) => {

    const { targetEquipment, reserveId, method, reserve_date, reserve_period } = req.body;

    if (!targetEquipment || method === undefined || !reserve_date || !reserve_period) {
        return res.send({ type:'error', message:'請求資料不完整。'});
    }

    try {

        if(!(req.user?.affidavit?.status)) return res.send({ type:'error', message:'切結書尚未簽核。'});

        const equipment = await equipmentModel.findOne({ token: targetEquipment, status: true, isDeleted: false, users: req.user.token });

        if (!equipment) return res.send({ type:'error', message:'儀器資料不存在。'});

        const reservation = equipment.reservation.find((item) => item.reserveId === reserveId);

        // 將日期與時段組合成預約時間
        const reserveDateTime = new Date(`${reserve_date}T${reserve_period}:00`);
        const now = new Date();

        if (method === 'reserve') {

            // 判斷是否為同實驗室使用者
            const isLabUser = req.user.lab == equipment.asset;

            // 取得今天日期
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // 計算最晚可預約日期
            const maxDate = new Date(today);
            maxDate.setDate(maxDate.getDate() + (isLabUser ? ReservationDays.lab : ReservationDays.normal));

            // 前端傳入預約日期
            const targetDate = new Date(`${reserve_date}T00:00:00`);

            // 驗證預約日期範圍
            if (isNaN(targetDate.getTime()) || targetDate < today || targetDate > maxDate) {
                return res.send({
                    type:'error',
                    message: isLabUser ? '僅能預約今天至未來七天內的時段。' : '僅能預約今天至未來六天內的時段。'
                });
            }

            // 只能預約當前時間之後的時段
            if (reserveDateTime <= now) {
                return res.send({ type:'error', message:'無法預約已經開始或已過去的時段。'});
            }

            // 時段已被管理員禁用
            if (reservation?.status === -1) {
                return res.send({ type:'error', message:'本時段已被禁用，無法預約。'});
            }

            // 時段已經有其他預約
            if (reservation){
                return res.send({ type:'error', message:'本時段已被預約（請選擇其他時段）。'});
            }

            const newReservation = {
                reserveId: uuidv4(),
                user: req.user.token,
                lab: req.user.lab,
                reserve_date,
                reserve_period,
                status: 1,
                payment: {
                    amount: equipment.rate,
                    status: false
                }
            };

            equipment.reservation.push(newReservation);

        } 
        else if (method === 'cancel') {

            if (!reservation) return res.send({ type:'error', message:'預約資料不存在。'});

            // 確認預約是否為目前使用者本人
            if (reservation.user !== req.user.token) {
                return res.send({ type:'error', message:'無法取消其他使用者的預約。'});
            }

            // 已簽到不可取消
            if (reservation.status == 2 || reservation.status == 3) {
                return res.send({
                    type:'error',
                    message:'取消預約失敗（該預約已簽到）。'
                });
            }

            // 預約開始前至少 X 分鐘才可以取消
            const cancelDeadline = new Date(reserveDateTime.getTime() - LimitMinute * 60 * 1000);

            if (now >= cancelDeadline) {
                return res.send({ type:'error', message:`預約開始前 ${ LimitMinute } 分鐘內無法取消預約。`});
            }

            equipment.reservation = equipment.reservation.filter((item) => {
                return item.reserveId !== reserveId;
            });

        } 
        else {
            return res.send({ type:'error', message:'無效的操作。'});
        }

        await equipment.save();

        return res.send({
            type:'success',
            message: method === 'reserve' ? '預約時段成功！' : '預約取消成功！'
        });

    } catch (e) {
        console.log(e);

        return res.send({
            type:'error',
            data: [],
            message:'伺服器錯誤，請洽客服人員協助。'
        });
    }

});

module.exports = router;
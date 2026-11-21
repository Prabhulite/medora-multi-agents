import { api } from '../../lib/api';
export type Employee = { id:number; employeeCode:string; fullName:string; departmentName:string|null; designation:string|null; employmentType:string; joinDate:string; status:string; basicSalary?:number };
export type Attendance = { id:number; employeeCode:string|null; employeeName:string|null; workDate:string; status:string; checkIn:string|null; checkOut:string|null; isLate:boolean; isEarlyOut:boolean; lateMinutes:number; earlyMinutes:number };
export type LeaveRequest = { id:number; requestNo:string; employeeId:number; leaveTypeId:number; fromDate:string; toDate:string; days:number; status:string; reason:string|null };
const data = <T>(r: { data: { data: T } }) => r.data.data;
export const hrApi = {
  employees: () => api.get<{data:Employee[]}>('/hr/employees').then(data),
  attendance: () => api.get<{data:Attendance[]}>('/hr/attendance').then(data),
  leave: () => api.get<{data:LeaveRequest[]}>('/hr/leave').then(data),
  createEmployee: (input: object) => api.post<{data:Employee}>('/hr/employees', input).then(data),
  recordAttendance: (input: object) => api.post<{data:Attendance}>('/hr/attendance', input).then(data),
  approveLeave: (id:number) => api.post(`/hr/leave/${id}/approve`, {}).then(data),
  rejectLeave: (id:number) => api.post(`/hr/leave/${id}/reject`, {}).then(data),
};
export type SalaryComponent = { id:number; code:string; name:string; kind:string; calcType:string; amount:number; percentage:number; isStatutory:boolean; isActive:boolean };
export type PayrollRun = { id:number; runNo:string; period:string; status:string; employeeCount:number; totalGross:number; totalDeductions:number; totalNet:number };
export type Payslip = { id:number; employeeCode:string; employeeName:string; period?:string; grossEarnings:number; totalDeductions:number; netPay:number; lines?:Array<{kind:string;name:string;amount:number}> };
export const payrollApi = {
  components: () => api.get<{data:SalaryComponent[]}>('/hr/salary-components').then(data),
  loans: () => api.get<{data:unknown[]}>('/hr/loans').then(data),
  runs: () => api.get<{data:PayrollRun[]}>('/hr/payroll-runs').then(data),
  payslips: () => api.get<{data:Payslip[]}>('/hr/payslips').then(data),
  generate: (period:string) => api.post<{data:PayrollRun}>('/hr/payroll-runs/generate', { period }).then(data),
  approve: (id:number) => api.post(`/hr/payroll-runs/${id}/approve`, {}).then(data),
  pay: (id:number, paymentReference:string) => api.post(`/hr/payroll-runs/${id}/pay`, { paymentReference }).then(data),
  payslip: (id:number) => api.get<{data:Payslip}>(`/hr/payslips/${id}`).then(data),
};

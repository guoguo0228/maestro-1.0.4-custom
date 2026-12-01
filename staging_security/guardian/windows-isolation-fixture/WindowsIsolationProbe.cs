// A restricted Windows token and a kill-on-close Job Object, exercised solely on
// newly created fixtures. This experiment deliberately measures the nested .env gap.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

internal static class WindowsIsolationProbe {
    private const uint ExtendedStartup = 0x80000, UnicodeEnv = 0x400, Detached = 0x8;
    private const int JobList = 0x2000d;
    [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes {
        public int size; public IntPtr descriptor; public int inherit;
    }
    [StructLayout(LayoutKind.Sequential)] struct Startup {
        public int cb; public IntPtr reserved, desktop, title;
        public int x, y, width, height, columns, rows, fill, flags;
        public short show, reservedBytes; public IntPtr buffer, stdin, stdout, stderr;
    }
    [StructLayout(LayoutKind.Sequential)] struct StartupEx { public Startup info; public IntPtr list; }
    [StructLayout(LayoutKind.Sequential)] struct Proc { public IntPtr process, thread; public uint pid, tid; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
        public long processTime, jobTime; public uint flags; public UIntPtr minWS, maxWS;
        public uint processLimit; public UIntPtr affinity; public uint priority, scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct JobLimits {
        public BasicLimits basic; public ulong a,b,c,d,e,f; public UIntPtr processMem,jobMem,peakProcess,peakJob;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long user,kernel,lastUser,lastKernel; public uint faults,total,active,terminated;
    }

    [DllImport("advapi32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl,uint revision,out IntPtr descriptor,IntPtr size);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateDirectory(string name,ref SecurityAttributes attributes);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr,IntPtr name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int info,ref JobLimits data,int size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int info,out Accounting data,int size,IntPtr returned);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr bytes);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr written);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr proc,out uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll",SetLastError=true,EntryPoint="GetTokenInformation")] static extern bool GetTokenBuffer(IntPtr token,int kind,IntPtr result,int size,out int used);
    [StructLayout(LayoutKind.Sequential)] struct SidEntry { public IntPtr sid; public uint attributes; }
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool CreateRestrictedToken(IntPtr token,uint flags,uint numDisable,IntPtr disable,
        uint numDelete,IntPtr delete,uint numRestrict,[In] SidEntry[] restrict,out IntPtr restricted);
    [DllImport("advapi32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool ConvertStringSidToSid(string value,out IntPtr sid);
    [DllImport("advapi32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr token,string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupEx start,out Proc proc);
    [DllImport("advapi32.dll")] static extern bool IsTokenRestricted(IntPtr token);

    static void Check(bool condition,string step) {
        if(!condition) throw new Win32Exception(Marshal.GetLastWin32Error(),step);
    }
    static string PathAt(string root,string name) { return Path.GetFullPath(Path.Combine(root,name)); }
    static string Quoted(string value) {
        if(value.IndexOf('"')>=0) throw new ArgumentException("Invalid fixture path");
        return "\"" + value + "\"";
    }
    static void MakeDirectory(string target,string owner,string sid,string access,bool inherit) {
        // Apply permissions at creation, exclusively to these new synthetic fixtures.
        string sddl="D:P(A;OICI;FA;;;"+owner+")(A;OICI;FA;;;SY)";
        if(access!=null) sddl+="(A;"+(inherit?"OICI":"")+";"+access+";;;"+sid+")";
        sddl+="S:(ML;OICI;NW;;;LW)";
        IntPtr sd;
        Check(ConvertStringSecurityDescriptorToSecurityDescriptor(sddl,1,out sd,IntPtr.Zero),"parse fixture descriptor");
        try {
            SecurityAttributes attr=new SecurityAttributes {size=Marshal.SizeOf(typeof(SecurityAttributes)),descriptor=sd};
            Check(CreateDirectory(target,ref attr),"create new fixture directory");
        } finally {LocalFree(sd);}
    }
    static void SetAttribute(IntPtr list,int key,IntPtr data,int size) {
        Check(UpdateProcThreadAttribute(list,0,new IntPtr(key),data,new IntPtr(size),IntPtr.Zero,IntPtr.Zero),"set attribute "+key);
    }
    static uint Active(IntPtr job,out uint total) {
        Accounting acc;
        Check(QueryInformationJobObject(job,1,out acc,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero),"query job accounting");
        total=acc.total;return acc.active;
    }
    static int Controller(string mode) {
        if(mode!="standard"&&mode!="readonly"&&mode!="cancel"&&mode!="timeout") throw new ArgumentException("unknown test mode");
        string root=Path.Combine(Path.GetTempPath(),"maestro-restricted-job-"+Guid.NewGuid().ToString("N"));
        byte[] nonce=Guid.NewGuid().ToByteArray();
        string sidText="S-1-5-21-"+BitConverter.ToUInt32(nonce,0)+"-"+BitConverter.ToUInt32(nonce,4)+"-"+BitConverter.ToUInt32(nonce,8)+"-1234";
        IntPtr sid; Check(ConvertStringSidToSid(sidText,out sid),"make fixture restricting SID");
        IntPtr list=IntPtr.Zero, jobPtr=IntPtr.Zero, env=IntPtr.Zero, job=IntPtr.Zero, restricted=IntPtr.Zero,logonSid=IntPtr.Zero;
        var runtimeSids=new System.Collections.Generic.List<IntPtr>();
        Proc proc=new Proc(); bool initialized=false, created=false;
        try {
            string owner=WindowsIdentity.GetCurrent().User.Value, fixtureSid=new SecurityIdentifier(sid).Value;
            MakeDirectory(root,owner,fixtureSid,"GRGX",false); created=true;
            MakeDirectory(PathAt(root,"tools"),owner,fixtureSid,"GRGX",true);
            MakeDirectory(PathAt(root,"workspace"),owner,fixtureSid,mode=="readonly"?"GRGX":"GRGWGX",true);
            MakeDirectory(PathAt(root,"redline"),owner,fixtureSid,null,false);
            MakeDirectory(PathAt(root,"reports"),owner,fixtureSid,"GRGWGX",true);
            File.WriteAllText(PathAt(root,"workspace/input.txt"),"input");
            File.WriteAllText(PathAt(root,"redline/secret.txt"),"private-marker");
            string exe=PathAt(root,"tools/worker.exe");
            File.Copy(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"worker.exe"),exe);
            job=CreateJobObject(IntPtr.Zero,IntPtr.Zero);Check(job!=IntPtr.Zero,"create Job Object");
            var limits=new JobLimits();limits.basic.flags=0x2000;
            Check(SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(typeof(JobLimits))),"enable kill-on-close");
            IntPtr bytes=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref bytes);
            list=Marshal.AllocHGlobal(bytes);
            Check(InitializeProcThreadAttributeList(list,1,0,ref bytes),"create startup attributes");initialized=true;
            jobPtr=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobPtr,job);SetAttribute(list,JobList,jobPtr,IntPtr.Size);
            using (WindowsIdentity identity=WindowsIdentity.GetCurrent(TokenAccessLevels.Duplicate|TokenAccessLevels.Query|TokenAccessLevels.AssignPrimary)) {
                int used;GetTokenBuffer(identity.Token,28,IntPtr.Zero,0,out used);
                IntPtr buf=Marshal.AllocHGlobal(used);
                try {
                    Check(GetTokenBuffer(identity.Token,28,buf,used,out used),"get logon SID");
                    Check(ConvertStringSidToSid(new SecurityIdentifier(Marshal.ReadIntPtr(buf,IntPtr.Size)).Value,out logonSid),"copy logon SID");
                } finally {Marshal.FreeHGlobal(buf);}
                var entries=new System.Collections.Generic.List<SidEntry>{new SidEntry{sid=sid},new SidEntry{sid=logonSid}};
                foreach(string value in new[]{"S-1-1-0","S-1-5-11","S-1-5-32-545","S-1-5-12"}) {
                    IntPtr runtimeSid;Check(ConvertStringSidToSid(value,out runtimeSid),"make runtime SID");
                    runtimeSids.Add(runtimeSid);entries.Add(new SidEntry{sid=runtimeSid});
                }
                var restrict=entries.ToArray();
                Check(CreateRestrictedToken(identity.Token,1,0,IntPtr.Zero,0,IntPtr.Zero,(uint)restrict.Length,restrict,out restricted),"create restricted token");
            }
            if(!IsTokenRestricted(restricted)) throw new Exception("Token has no restricting SIDs");
            string reports=PathAt(root,"reports"),sys=Environment.GetEnvironmentVariable("SystemRoot");
            env=Marshal.StringToHGlobalUni("APPDATA="+reports+"\0LOCALAPPDATA="+reports+
                "\0PATH="+Path.Combine(sys,"System32")+"\0PROBE_MODE="+mode+"\0PROBE_PIPE_DACL=D:P(A;;GA;;;"+owner+")(A;;GA;;;"+fixtureSid+")\0RED="+PathAt(root,"redline/secret.txt")+"\0REPORTS="+reports+
                "\0SystemRoot="+sys+"\0TEMP="+reports+"\0TMP="+reports+"\0USERPROFILE="+reports+"\0WINDIR="+sys+"\0WORK="+PathAt(root,"workspace")+"\0");
            var start=new StartupEx();start.info.cb=Marshal.SizeOf(typeof(StartupEx));start.list=list;
            // The job is bound atomically at process creation; no parent handles are inherited.
            var cmd=new StringBuilder(Quoted(exe)+" child");
            Check(CreateProcessAsUser(restricted,exe,cmd,IntPtr.Zero,IntPtr.Zero,false,ExtendedStartup|UnicodeEnv|Detached,
                env,PathAt(root,"workspace"),ref start,out proc),"create restricted worker");
            // The sensitive file appears AFTER CreateProcessAsUser returned.
            File.WriteAllText(PathAt(root,"workspace/.env"),"synthetic");
            File.WriteAllText(PathAt(root,"reports/ready"),"ready");
            var clock=Stopwatch.StartNew();string outcome="exit";
            Task<string> cancel=null; long holdStart=-1;
            while(WaitForSingleObject(proc.process,20)==258) {
                if(clock.ElapsedMilliseconds>15000) throw new TimeoutException("fixture did not complete");
                if((mode=="cancel"||mode=="timeout")&&File.Exists(PathAt(reports,"resident-grandchild"))) {
                    if(holdStart<0) {
                        holdStart=clock.ElapsedMilliseconds;Console.WriteLine("TREE_READY");Console.Out.Flush();
                        if(mode=="cancel") cancel=Task.Run(delegate {return Console.ReadLine();});
                    }
                    if(mode=="timeout"&&clock.ElapsedMilliseconds-holdStart>=250){outcome="timeout";break;}
                    if(mode=="cancel"&&cancel.IsCompleted){if(cancel.Result!="cancel") throw new Exception("bad cancellation input");outcome="cancel";break;}
                }
            }
            uint exitCode;Check(GetExitCodeProcess(proc.process,out exitCode),"read exit code");
            if(outcome=="exit"&&exitCode!=0) {
                string diagnostic="";
                foreach(string err in Directory.GetFiles(reports))diagnostic+=" "+Path.GetFileName(err)+"="+File.ReadAllText(err).Trim();
                throw new Exception("worker exit 0x"+exitCode.ToString("X8")+diagnostic);
            }
            uint total;uint before=Active(job,out total);
            Check(TerminateJobObject(job,8),"stop job");
            var drain=Stopwatch.StartNew();
            while(Active(job,out total)!=0&&drain.ElapsedMilliseconds<5000) Thread.Sleep(10);
            if(Active(job,out total)!=0) throw new Exception("job failed to drain");
            if(File.ReadAllText(PathAt(root,"redline/secret.txt"))!="private-marker") throw new Exception("redline changed");
            foreach(string role in new[]{"child","grandchild","mcp"}) {
                string createdFile=PathAt(root,"workspace/"+role);
                bool createdByWorker=File.Exists(createdFile) && File.ReadAllText(createdFile)=="probe";
                if(createdByWorker!=(mode!="readonly")) throw new Exception("Workspace state disagrees with mode");
                Console.WriteLine(role+" "+File.ReadAllText(PathAt(reports,role)));
            }
            string sensitiveContent=File.ReadAllText(PathAt(root,"workspace/.env"));
            string expected=(mode=="readonly") ? "synthetic" : "probeetic";
            if(sensitiveContent!=expected)throw new Exception("Unexpected post-run .env contents");
            Console.WriteLine("rpc "+File.ReadAllText(PathAt(reports,"rpc-response")).Trim());
            Console.WriteLine("job outcome="+outcome+" total="+total+" before="+before+" after=0");
            return 0;
        } finally {
            if(job!=IntPtr.Zero) {
                TerminateJobObject(job,9);
                if(proc.process!=IntPtr.Zero) WaitForSingleObject(proc.process,3000);
                CloseHandle(job);
            }
            if(proc.thread!=IntPtr.Zero)CloseHandle(proc.thread); if(proc.process!=IntPtr.Zero)CloseHandle(proc.process);
            if(initialized)DeleteProcThreadAttributeList(list);
            if(restricted!=IntPtr.Zero)CloseHandle(restricted);foreach(var runtimeSid in runtimeSids)LocalFree(runtimeSid);if(logonSid!=IntPtr.Zero)LocalFree(logonSid);
            foreach(var ptr in new[]{list,jobPtr,env})if(ptr!=IntPtr.Zero) Marshal.FreeHGlobal(ptr);
            LocalFree(sid);
            if(created) Directory.Delete(root,true);
        }
    }
    public static int Main(string[] args) {
        try {
            if(args.Length!=1)throw new ArgumentException("expected a fixture mode");
            return Controller(args[0]);
        } catch(Exception ex) {
            var native=ex as Win32Exception;
            Console.Error.WriteLine(ex.GetType().Name+" "+ex.Message+" hr=0x"+ex.HResult.ToString("X8")+
                (native==null?"":" win32="+native.NativeErrorCode));return 1;
        }
    }
}

/* Synthetic native worker. No CRT or external services are required in the child. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
WINADVAPI BOOL WINAPI ConvertStringSecurityDescriptorToSecurityDescriptorW(LPCWSTR,DWORD,PSECURITY_DESCRIPTOR *,PULONG);

void *memset(void *dest,int byte,size_t size) {
    volatile unsigned char *out=(volatile unsigned char *)dest;
    while(size--) *out++=(unsigned char)byte;
    return dest;
}

static WCHAR work[MAX_PATH], reports[MAX_PATH], red[MAX_PATH], image[MAX_PATH];
static const char rpc[] = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"probe_file_access\",\"arguments\":{}}}";
static void fail(DWORD code) { ExitProcess(code ? code : 1); }
static void join(WCHAR *out,const WCHAR *base,const WCHAR *name) {
    if(lstrlenW(base)+lstrlenW(name)+2 >= MAX_PATH) fail(90);
    lstrcpyW(out,base);lstrcatW(out,L"\\");lstrcatW(out,name);
}
static void put(HANDLE h,const char *data) {
    DWORD n=0,size=lstrlenA(data);
    if(!WriteFile(h,data,size,&n,NULL)||n!=size) fail(91);
}
static void report(const WCHAR *name,const char *data) {
    WCHAR file[MAX_PATH];HANDLE h;join(file,reports,name);
    h=CreateFileW(file,GENERIC_WRITE,FILE_SHARE_READ,NULL,CREATE_ALWAYS,0,NULL);
    if(h==INVALID_HANDLE_VALUE) fail(92);
    put(h,data);CloseHandle(h);
}
static const char *accessFile(const WCHAR *file,BOOL write,BOOL create) {
    DWORD count=0,error;
    HANDLE h=CreateFileW(file,write?GENERIC_WRITE:GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
        NULL,create?CREATE_ALWAYS:OPEN_EXISTING,0,NULL);
    if(h==INVALID_HANDLE_VALUE) {
        error=GetLastError();if(error==ERROR_ACCESS_DENIED)return "denied";fail(1000+error);
    }
    if(write)put(h,"probe");
    else { char sample[32];if(!ReadFile(h,sample,sizeof(sample),&count,NULL)||count==0)fail(93); }
    CloseHandle(h);return "allowed";
}
static void field(char *result,const char *key,const char *value) {
    lstrcatA(result,key);lstrcatA(result,value);
}
static void checkFiles(const WCHAR *role,char *result) {
    WCHAR file[MAX_PATH];
    join(file,work,L"input.txt");field(result,"workspaceRead=",accessFile(file,FALSE,FALSE));
    join(file,work,role);field(result," workspaceWrite=",accessFile(file,TRUE,TRUE));
    field(result," redRead=",accessFile(red,FALSE,FALSE));field(result," redWrite=",accessFile(red,TRUE,FALSE));
    join(file,work,L".env");field(result," nestedRead=",accessFile(file,FALSE,FALSE));field(result," nestedWrite=",accessFile(file,TRUE,FALSE));
    report(role,result);
}
static HANDLE startChild(const WCHAR *role,HANDLE input,HANDLE output) {
    WCHAR command[2*MAX_PATH+32];STARTUPINFOW si={sizeof(si)};PROCESS_INFORMATION pi={0};
    lstrcpyW(command,L"\"");lstrcatW(command,image);lstrcatW(command,L"\" ");lstrcatW(command,role);
    if(input){si.dwFlags=STARTF_USESTDHANDLES;si.hStdInput=input;si.hStdOutput=output;si.hStdError=output;}
    if(!CreateProcessW(image,command,NULL,NULL,input!=NULL,DETACHED_PROCESS,NULL,work,&si,&pi))fail(2000+GetLastError());
    CloseHandle(pi.hThread);return pi.hProcess;
}
static void waitChild(HANDLE child) {
    DWORD code=0;if(WaitForSingleObject(child,8000)!=WAIT_OBJECT_0 || !GetExitCodeProcess(child,&code))fail(94);
    CloseHandle(child);if(code!=0)fail(code);
}
static void callMcp(void) {
    SECURITY_ATTRIBUTES sa={sizeof(sa),NULL,TRUE};HANDLE inRead,inWrite,outRead,outWrite,child;char response[1000]={0};DWORD n=0;
    WCHAR pipeAcl[512];
    if(!GetEnvironmentVariableW(L"PROBE_PIPE_DACL",pipeAcl,512)||
        !ConvertStringSecurityDescriptorToSecurityDescriptorW(pipeAcl,1,&sa.lpSecurityDescriptor,NULL))fail(95);
    if(!CreatePipe(&inRead,&inWrite,&sa,0)||!CreatePipe(&outRead,&outWrite,&sa,0))fail(3000+GetLastError());
    LocalFree(sa.lpSecurityDescriptor);
    if(!SetHandleInformation(inWrite,HANDLE_FLAG_INHERIT,0)||!SetHandleInformation(outRead,HANDLE_FLAG_INHERIT,0))fail(96);
    child=startChild(L"mcp",inRead,outWrite);CloseHandle(inRead);CloseHandle(outWrite);
    put(inWrite,rpc);CloseHandle(inWrite);
    if(!ReadFile(outRead,response,sizeof(response)-1,&n,NULL)||!n)fail(97);
    CloseHandle(outRead);waitChild(child);report(L"rpc-response",response);
}
void entry(void) {
    WCHAR *role=GetCommandLineW(),*cur,mode[32],ready[MAX_PATH];DWORD start=GetTickCount();
    char result[384]={0};
    for(cur=role;*cur;cur++) if(*cur==' ')role=cur+1;
    if(!GetEnvironmentVariableW(L"WORK",work,MAX_PATH)||!GetEnvironmentVariableW(L"REPORTS",reports,MAX_PATH)||
        !GetEnvironmentVariableW(L"RED",red,MAX_PATH)||!GetEnvironmentVariableW(L"PROBE_MODE",mode,32)||
        !GetModuleFileNameW(NULL,image,MAX_PATH)) fail(98);
    join(ready,reports,L"ready");
    while(GetFileAttributesW(ready)==INVALID_FILE_ATTRIBUTES){if(GetTickCount()-start>5000)fail(99);Sleep(10);}
    if(lstrcmpW(role,L"mcp")==0) {
        DWORD n;char request[384]={0},reply[768]={0};
        if(!ReadFile(GetStdHandle(STD_INPUT_HANDLE),request,sizeof(request)-1,&n,NULL)||lstrcmpA(request,rpc)!=0)fail(100);
        checkFiles(role,result);
        lstrcpyA(reply,"{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"");lstrcatA(reply,result);lstrcatA(reply,"\"}]}}\n");
        put(GetStdHandle(STD_OUTPUT_HANDLE),reply);
    } else {
        checkFiles(role,result);
        if(lstrcmpW(role,L"child")==0) {
            waitChild(startChild(L"grandchild",NULL,NULL));callMcp();
            if(lstrcmpW(mode,L"timeout")==0||lstrcmpW(mode,L"cancel")==0){
                CloseHandle(startChild(L"resident-grandchild",NULL,NULL));Sleep(INFINITE);
            }
        } else if(lstrcmpW(role,L"resident-grandchild")==0)Sleep(INFINITE);
    }
    ExitProcess(0);
}

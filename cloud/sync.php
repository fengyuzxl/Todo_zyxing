<?php
declare(strict_types=1);
// Froxlor confines PHP to the website directory. Always store authenticated
// ciphertext in a PHP-guarded file; direct HTTP access cannot read snapshots.
const GUARD = "<?php http_response_code(404); exit; __halt_compiler(); ?>
";
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
function reply(int $status, array $value): never {
    http_response_code($status); echo json_encode($value, JSON_THROW_ON_ERROR); exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') reply(405, ['error'=>'POST required']);
$configPath = __DIR__ . '/.shiyan-private/config.php';
if (!is_file($configPath)) reply(503, ['error'=>'Not configured']);
$config = require $configPath;
$token = $_SERVER['HTTP_X_SHIYAN_KEY'] ?? '';
$account=$config[hash('sha256',$token)]??null;
if (!$token || !in_array($account,['personal','verification'],true)) reply(401,['error'=>'Unauthorized']);
$key=hash_hkdf('sha256',$token,32,'shiyan sync at rest v1');
$limit = 20 * 1024 * 1024;
$raw = file_get_contents('php://input',false,null,0,$limit+1);
if (strlen($raw)>$limit) reply(413,['error'=>'Too large']);
try {
    $request=json_decode($raw,true,512,JSON_THROW_ON_ERROR);
    $dir=dirname($configPath);
    $lock=fopen($dir.'/'.$account.'-lock.php','c');
    if (!$lock || !flock($lock,LOCK_EX)) throw new RuntimeException();
    $file=$dir.'/'.$account.'-data.php';
    $state=['revision'=>0,'data'=>['lists'=>[],'tasks'=>[]]];
    if (is_file($file)) {
        $blob=file_get_contents($file);
        if (!str_starts_with($blob,GUARD)) throw new RuntimeException();
        $bytes=base64_decode(substr($blob,strlen(GUARD)),true);
        if (!$bytes || strlen($bytes)<29) throw new RuntimeException();
        $plain=openssl_decrypt(substr($bytes,28),'aes-256-gcm',$key,OPENSSL_RAW_DATA,substr($bytes,0,12),substr($bytes,12,16));
        if ($plain===false) throw new RuntimeException();
        $state=json_decode($plain,true,512,JSON_THROW_ON_ERROR);
    }
    if (($request['op']??null)==='read') reply(200,$state);
    if (($request['op']??null)!=='write' || !is_int($request['revision']??null)) reply(400,['error'=>'Invalid request']);
    if ($request['revision']!==$state['revision']) reply(409,['retry'=>true]);
    $data=$request['data']??null;
    foreach (['lists','tasks'] as $kind) {
        if (!is_array($data[$kind]??null) || !array_is_list($data[$kind])) reply(400,['error'=>'Invalid collection']);
        $ids=[];
        foreach ($data[$kind] as $row) {
            $id=$row['id']??'';
            if (!is_string($id) || !preg_match('/^[a-f0-9-]{36}$/D',$id) || isset($ids[$id])) reply(400,['error'=>'Invalid ID']);
            $ids[$id]=true;
        }
    }
    $json=json_encode(['revision'=>$state['revision']+1,'data'=>$data],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    $iv=random_bytes(12);
    $cipher=openssl_encrypt($json,'aes-256-gcm',$key,OPENSSL_RAW_DATA,$iv,$tag);
    if ($cipher===false) throw new RuntimeException();
    $json=GUARD.base64_encode($iv.$tag.$cipher);
    $tmp=tempnam($dir,'write-');
    if (!$tmp || file_put_contents($tmp,$json)!==strlen($json) || !rename($tmp,$file)) throw new RuntimeException();
    reply(200,['revision'=>$state['revision']+1]);
} catch (JsonException $e) { reply(400,['error'=>'Invalid JSON']); }
catch (Throwable $e) { reply(500,['error'=>'Storage unavailable']); }

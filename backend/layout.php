<?php
function layout_coordinate($value,$nullable=false) {
  if($nullable&&$value===null)return null;
  if((!is_int($value)&&!is_float($value))||!is_finite((float)$value)||abs($value)>10000)throw new ApiError('节点位置不正确');
  return (float)$value;
}
function save_layout($db,$u,$project,$data) {
  // Called under the project write lock. Patch coordinates only; content edits are independent.
  $positions=$data['positions']??null;$parent=$data['parent_id']??null;
  if(!is_array($positions)||!count($positions)||count($positions)>2000)throw new ApiError('布局需包含 1 至 2000 个对象');
  $records=[];$seen=[];
  foreach($positions as $p) {
    if(!is_array($p)||!is_string($p['id']??null)||isset($seen[$p['id']]))throw new ApiError('布局对象编号缺失或重复');
    $seen[$p['id']]=true;
    if(!isset($p['from'])||!is_array($p['from'])||!array_key_exists('x',$p['from'])||!array_key_exists('y',$p['from']))throw new ApiError('缺少原始位置，请刷新后重试');
    $x=layout_coordinate($p['x']??null);$y=layout_coordinate($p['y']??null);
    $fromX=layout_coordinate($p['from']['x'],true);$fromY=layout_coordinate($p['from']['y'],true);
    $row=query($db,'SELECT * FROM entities WHERE id=? AND project_id=? FOR UPDATE',[$p['id'],$project])->fetch();
    if(!$row)throw new ApiError('布局对象不存在于当前项目',404);
    $before=entity_record($row);
    if($parent!==$before['parent_id'])throw new ApiError('布局对象必须属于当前图层');
    $same=isset($before['x'],$before['y'])&&(float)$before['x']===$x&&(float)$before['y']===$y;
    if(!$same) {
      $currentX=isset($before['x'])?(float)$before['x']:null;$currentY=isset($before['y'])?(float)$before['y']:null;
      if($currentX!==$fromX||$currentY!==$fromY)throw new ApiError('对象位置已被其他成员调整，请刷新后重新移动',409);
      $after=array_merge($before,['x'=>$x,'y'=>$y,'version'=>$before['version']+1,'updated_at'=>timestamp()]);
      query($db,'UPDATE entities SET body=?,version=? WHERE id=? AND project_id=?',[json_encode($after,JSON_UNESCAPED_UNICODE),$after['version'],$after['id'],$project]);
      log_change($db,$u,$project,'修改','对象',$after['id'],$after['name'],$before,$after);
    } else $after=$before;
    $records[]=$after;
  }
  return $records;
}
